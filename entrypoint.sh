#!/bin/sh
set -e
# Fix ownership of the data volume and copied database files at startup. Only touches files not
# already owned by dosh, and -h changes symlinks themselves rather than whatever they point to.
find /data ! -user dosh -exec chown -h dosh:dosh {} +
exec su-exec dosh node --experimental-sqlite dist/server.js
