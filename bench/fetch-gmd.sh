#!/bin/sh
# Downloads the full Groove MIDI Dataset (MIDI only, about 3 MB) into
# bench/data/gmd-full, for the swing test and for tuning. Not committed.
# Licence: CC BY 4.0, Google LLC (see bench/README.md).
set -e
cd "$(dirname "$0")/data"
mkdir -p gmd-full
curl -sSfL -o gmd-full/groove.zip https://storage.googleapis.com/magentadata/datasets/groove/groove-v1.0.0-midionly.zip
cd gmd-full && unzip -qo groove.zip && rm groove.zip
echo "Groove MIDI Dataset downloaded to bench/data/gmd-full/groove"
