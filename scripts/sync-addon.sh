#!/bin/sh
# Copy the shared library into the add-on. The add-on is packaged on
# its own, so it cannot import from ../lib.
set -e
cd "$(dirname "$0")/.."
cp lib/ledger.js lib/rules.js addon/lib/
