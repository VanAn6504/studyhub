FROM clamav/clamav:1.5
COPY clamd.conf /etc/clamav/clamd.conf
COPY start.sh /usr/local/bin/studyhub-clamav
COPY health.sh /usr/local/bin/studyhub-clamav-health
RUN chmod 755 /usr/local/bin/studyhub-clamav /usr/local/bin/studyhub-clamav-health
ENTRYPOINT ["/usr/local/bin/studyhub-clamav"]
HEALTHCHECK --start-period=120s --interval=10s --timeout=5s --retries=24 CMD studyhub-clamav-health
