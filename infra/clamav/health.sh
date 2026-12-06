#!/bin/sh
set -eu
# Explicit IPv4 and framed command: localhost may resolve only to ::1 in the image.
printf 'nPING\n' | nc -w 2 127.0.0.1 3310 | grep -qx PONG
