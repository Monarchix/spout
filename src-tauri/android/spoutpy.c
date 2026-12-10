/* `python` for Android: the official build ships libpython but no program. */
#include <Python.h>
int main(int argc, char **argv) { return Py_BytesMain(argc, argv); }
