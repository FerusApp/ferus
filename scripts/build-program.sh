#!/bin/sh
# Builds the program twice: once for real, once with very short waiting times for the local chain only.
set -e
cd "$(dirname "$0")/../program"
PATH="${SOLANA_BIN:-$HOME/.local/share/solana/install/active_release/bin}:$PATH"
nice -n 10 cargo-build-sbf
mkdir -p target/short
nice -n 10 cargo-build-sbf --features short-waits --sbf-out-dir target/short
nice -n 10 cargo-build-sbf
