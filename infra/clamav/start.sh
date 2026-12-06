#!/bin/sh
set -eu
umask 077
# Update before clamd loads signatures, avoiding the freshclam/clamd startup race.
chown -R clamav:clamav /var/lib/clamav
grep -v '^NotifyClamd' /etc/clamav/freshclam.conf > /tmp/studyhub-freshclam.conf
timeout 90 freshclam --foreground --stdout --config-file=/tmp/studyhub-freshclam.conf
rm /tmp/studyhub-freshclam.conf
exec /init "$@"
