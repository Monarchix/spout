"""Build the tools Spout ships inside its Android APK.

For each ABI it writes src-tauri/gen/android/app/src/main/jniLibs/<abi>/:
  libspoutpy.so  `python` (a launcher for the official CPython Android build)
  libffmpeg.so   ffmpeg   (youtubedl-android's build, as Seal uses)
  libffprobe.so  ffprobe
  libqjs.so      QuickJS-ng, the JavaScript runtime yt-dlp needs for YouTube
                 (Deno has no Android build; quickjs-ng's static Linux build runs as is)
  libspoutrt.so  a zip: py/lib (libpython + stdlib), site (spotDL and its
                 packages), fflib (exactly the libraries ffmpeg loads)
Android only lets an app run programs from its native-library folder, hence
the lib*.so names. The app unpacks libspoutrt.so on first start.

Needs: NDK_HOME, uv, maturin (`uv tool install maturin`), the Rust Android
targets. Downloads are pinned by SHA-256 and cached in src-tauri/target.

    python scripts/android-runtime.py [x86_64] [aarch64]
"""

import hashlib
import io
import os
import posixpath
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TAURI = ROOT / "src-tauri"
CACHE = TAURI / "target" / "android-runtime"
JNI = TAURI / "gen" / "android" / "app" / "src" / "main" / "jniLibs"
NDK = Path(os.environ["NDK_HOME"])
NDK_BIN = NDK / "toolchains" / "llvm" / "prebuilt" / "windows-x86_64" / "bin"
PY = "3.14"
API = 24

PY_URL = "https://www.python.org/ftp/python/3.14.9/python-3.14.9-{arch}-linux-android.tar.gz"
PY_SHA = {
    "x86_64": "af218190e6ad0fbce98e46c17ea495383db045488298cfdeb081278a86941170",
    "aarch64": "e2601ffefb36bd34f49e8743d7ba3dad793bb4478fe879d45773311868b85cc5",
}
MAVEN = "https://repo1.maven.org/maven2/io/github/junkfood02/youtubedl-android"
FF_AAR = (f"{MAVEN}/ffmpeg/0.18.1/ffmpeg-0.18.1.aar",
          "0a87ffa6cf912b0fe76c1a99b9107f543ee2f247935fae2c71f0822eb7bc5f49")
# Only for the few C libraries ffmpeg needs that its own aar leaves out.
LIB_AAR = (f"{MAVEN}/library/0.18.1/library-0.18.1.aar",
           "579b5fb480892b1abc2b218c2089699d52759cc8d7ba256bf876453f0365faef")
PYDANTIC_CORE = ("https://files.pythonhosted.org/packages/source/p/pydantic_core/pydantic_core-2.50.5.tar.gz",
                 "1e740886083ff95530d694e6a3f09ed914bcf92a496d16acd307c6c3484fc36d")
# No Android wheels; both fall back to pure Python when the C part is missing.
PURE_FROM_LINUX = ["rapidfuzz==3.14.7", "pymongo==4.20.2"]
ABI = {"x86_64": "x86_64", "aarch64": "arm64-v8a"}
QJS_URL = "https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjs-linux-{arch}"
QJS_SHA = {
    "x86_64": "85ded23b9fabe8c1644fc40a8d2bbdd71157affcbd807359c618cc717ee24d7d",
    "aarch64": "2c005c7171424a598d31c53c8dc4a0ae2e4958eb6fbb37908c885a307c78187c",
}


def fetch(url, sha):
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / url.rsplit("/", 1)[1]
    if not path.exists():
        print("download", url)
        data = urllib.request.urlopen(url, timeout=120).read()
        path.write_bytes(data)
    got = hashlib.sha256(path.read_bytes()).hexdigest()
    if got != sha:
        path.unlink()
        sys.exit(f"{url}: sha256 {got} is not the pinned {sha}")
    return path


def run(*cmd, **kw):
    print(">", *map(str, cmd))
    subprocess.run([str(c) for c in cmd], check=True, **kw)


def zip_reader(data):
    """read(name) for a zip that stores symlinks as small files (Termux)."""
    z = zipfile.ZipFile(io.BytesIO(data))
    names = {i.filename: i for i in z.infolist()}

    def read(name):
        info = names.get(name)
        if info is None:
            return None
        if stat.S_ISLNK(info.external_attr >> 16):
            target = z.read(info).decode()
            return read(posixpath.normpath(posixpath.join(posixpath.dirname(name), target)))
        return z.read(info)
    return read


def python_prefix(arch, out):
    """The CPython release's prefix (lib + include), symlinks turned into copies."""
    tar = tarfile.open(fetch(PY_URL.format(arch=arch), PY_SHA[arch]))
    members = {posixpath.normpath(m.name): m for m in tar.getmembers()}
    for name, m in members.items():
        if not name.startswith(("prefix/lib/", "prefix/include/")) or m.isdir():
            continue
        if name.startswith("prefix/lib/pkgconfig/"):
            continue
        src, src_name = m, name
        while src.issym():
            src_name = posixpath.normpath(posixpath.join(posixpath.dirname(src_name), src.linkname))
            src = members[src_name]
        dest = out / name[len("prefix/"):]
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(tar.extractfile(src).read())
    return out / "lib"


def clang(arch):
    return NDK_BIN / f"{arch}-linux-android{API}-clang.cmd"


def pydantic_core_wheel(arch, prefix, wheels):
    if list(wheels.glob(f"pydantic_core-*{ABI[arch].replace('-', '_')}.whl")):
        return
    src = CACHE / "pydantic_core-2.50.5"
    if not src.exists():
        tarfile.open(fetch(*PYDANTIC_CORE)).extractall(CACHE, filter="data")
    triple = f"{arch}-linux-android"
    key = triple.upper().replace("-", "_")
    env = dict(os.environ,
               PYO3_CROSS_LIB_DIR=str(prefix), PYO3_CROSS_PYTHON_VERSION=PY,
               **{f"CARGO_TARGET_{key}_LINKER": str(clang(arch)),
                  f"CC_{triple.replace('-', '_')}": str(clang(arch)),
                  f"AR_{triple.replace('-', '_')}": str(NDK_BIN / "llvm-ar.exe")})
    run("maturin", "build", "--release", "--target", triple, "-i", f"python{PY}",
        "--out", wheels, cwd=src, env=env)


def site_packages(arch, prefix, site):
    wheels = CACHE / "wheels"
    pydantic_core_wheel(arch, prefix, wheels)
    spotdl = next((TAURI / "resources").glob("spotdl-*.whl"))
    run("uv", "pip", "install", "--target", site, "--python-platform", f"{arch}-linux-android",
        "--python-version", PY, "--only-binary", ":all:", "--find-links", wheels, "--no-deps",
        "-r", TAURI / "android" / "requirements.txt", spotdl)
    pure = CACHE / f"pure-{arch}"
    run("uv", "pip", "install", "--target", pure, "--python-platform", f"{arch}-unknown-linux-gnu",
        "--python-version", PY, "--only-binary", ":all:", "--no-deps", *PURE_FROM_LINUX)
    for so in pure.rglob("*.so"):
        so.unlink()
    shutil.copytree(pure, site, dirs_exist_ok=True)
    shutil.copytree(TAURI / "android" / "curl_cffi", site / "curl_cffi", dirs_exist_ok=True)


def needed(path):
    out = subprocess.run([NDK_BIN / "llvm-readelf.exe", "-d", path], capture_output=True,
                         text=True, check=True).stdout
    return re.findall(r"\(NEEDED\).*\[(.*?)\]", out)


def ffmpeg(abi, bin_dir, fflib):
    ff = zipfile.ZipFile(fetch(*FF_AAR))
    lib = zipfile.ZipFile(fetch(*LIB_AAR))
    for name in ("libffmpeg.so", "libffprobe.so"):
        (bin_dir / name).write_bytes(ff.read(f"jni/{abi}/{name}"))
    readers = [zip_reader(ff.read(f"jni/{abi}/libffmpeg.zip.so")),
               zip_reader(lib.read(f"jni/{abi}/libpython.zip.so"))]
    fflib.mkdir(parents=True, exist_ok=True)
    seen, todo = set(), [bin_dir / "libffmpeg.so", bin_dir / "libffprobe.so"]
    while todo:
        for n in needed(todo.pop()):
            if n in seen:
                continue
            seen.add(n)
            data = next((d for r in readers if (d := r("usr/lib/" + n)) is not None), None)
            if data is None:
                continue  # a system library (libc, libm, libdl)
            (fflib / n).write_bytes(data)
            todo.append(fflib / n)


def quickjs(arch, out):
    shutil.copyfile(fetch(QJS_URL.format(arch=arch), QJS_SHA[arch]), out / "libqjs.so")


def build(arch):
    abi = ABI[arch]
    work = CACHE / f"build-{arch}"
    shutil.rmtree(work, ignore_errors=True)
    out = JNI / abi
    out.mkdir(parents=True, exist_ok=True)
    prefix = python_prefix(arch, work / "prefix")
    site_packages(arch, prefix, work / "site")
    ffmpeg(abi, out, work / "fflib")
    quickjs(arch, out)
    run(clang(arch), "-O2", "-fPIE", "-pie", "-I", prefix.parent / "include" / f"python{PY}", TAURI / "android" / "spoutpy.c",
        "-L", prefix, f"-lpython{PY}", "-o", out / "libspoutpy.so")
    with zipfile.ZipFile(out / "libspoutrt.so", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for top, src in (("py/lib", prefix), ("site", work / "site"), ("fflib", work / "fflib")):
            for f in sorted(src.rglob("*")):
                if f.is_file() and "__pycache__" not in f.parts:
                    z.write(f, f"{top}/{f.relative_to(src).as_posix()}")
    print(abi, "runtime", (out / "libspoutrt.so").stat().st_size // 2**20, "MB")


if __name__ == "__main__":
    for arch in sys.argv[1:] or ["x86_64", "aarch64"]:
        build(arch)
