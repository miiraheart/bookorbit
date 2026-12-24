# The gate's runtime: Node 24 with the command line tools the server calls. The database cases that extract a PDF cover
# (pdftoppm) or read a DjVu (djvulibre) cannot run without them. The audiobook cases set FFMPEG_PATH and FFPROBE_PATH to
# the binaries of their npm packages; ffmpeg is here for code that finds it on PATH, as in the app. jq is for the checks
# of the deploy command. The versions are Debian's, not those of the app's Alpine image. The base is pinned, so a gate
# never picks up a moved tag; the server runner builds this file from the live branch only, never from the commit it judges.
FROM node@sha256:49f7adaf9f1574bc45c20ea317139b39a59d7e758d0e93745e112fd85cb42623
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg poppler-utils djvulibre-bin jq \
  && apt-get clean \
  && for tool in ffmpeg ffprobe pdftoppm pdfinfo pdftotext ddjvu djvused jq; do command -v "$tool" > /dev/null || exit 1; done
