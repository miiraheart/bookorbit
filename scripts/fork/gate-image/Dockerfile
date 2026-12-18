# The gate's runtime: Node 24 with the tools the server shells out to, as the app image has them. Without them the
# database cases that write audiobook chapters (ffmpeg, ffprobe), extract a PDF cover (pdftoppm) or read a DjVu
# (djvulibre) cannot run. The base is pinned, so a gate never picks up a moved tag; the server runner builds this
# file from the live branch only, never from the commit it judges.
FROM node@sha256:49f7adaf9f1574bc45c20ea317139b39a59d7e758d0e93745e112fd85cb42623
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg poppler-utils djvulibre-bin \
  && apt-get clean \
  && for tool in ffmpeg ffprobe pdftoppm pdfinfo pdftotext ddjvu djvused; do command -v "$tool" > /dev/null || exit 1; done
