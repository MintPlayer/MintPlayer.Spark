# Point clouds for the tests

Public files, none of them from a customer.

| File | From | What it is |
|---|---|---|
| `simple.las`, `simple.laz` | PDAL, `test/data/las` and `test/data/laz` | The same 1,065 points in format 3, plain and packed |
| `with-color.las`, `with-color.copc.laz` | PDAL, `1.2-with-color` in `test/data/las` and `test/data/copc` | The same 1,065 points, in format 3 plain and in format 7 as COPC |
| `two-scans.e57` | PDAL, `A_B.e57` in `test/data/e57` | Two scans, of two and four points |
| `chunk-table.bin` | `autzen-classified.copc.laz` of the Hobu lidar bucket | Only its table of 278 chunks |

[PDAL](https://github.com/PDAL/PDAL) is under the BSD licence.
