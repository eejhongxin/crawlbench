#!/usr/bin/env bash
set -euo pipefail

# Rebuild from the checked-in data on a workstation or the benchmark server.
cd "$(dirname "${BASH_SOURCE[0]}")"
python3 -m unittest discover -s bench/tests
python3 bench/validate_data.py

(
  cd site
  npm run build
  npm test
)

echo "CrawlBench checks passed. Static files are ready in $PWD/site/dist/"
