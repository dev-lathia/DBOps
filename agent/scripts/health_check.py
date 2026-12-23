#!/usr/bin/env python3
"""health_check — a safe, idempotent, allow-listed script for the execute_script
action (Phase 4). This is the canonical example of a "run it now" script. It
performs a trivial, read-only health probe and exits 0. (Replace the body with a
real check as needed; it must be idempotent and safe to run on demand.)"""
import sys

def main():
    print("health_check: OK — heartbeat")
    return 0

if __name__ == "__main__":
    sys.exit(main())
