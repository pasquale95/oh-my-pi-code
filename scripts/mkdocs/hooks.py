"""MkDocs hooks that adapt GitHub-oriented Markdown for the site."""

import html
import posixpath
import re
from functools import partial
from pathlib import PurePosixPath

from mkdocs.utils import get_relative_url

# A hand-written table of contents: its heading and the link list right under it.
MANUAL_TOC = re.compile(r"(?m)^## Table of contents <!-- omit in toc -->\n\n(?:[ \t]*- .*\n)*")

# An image whose source is an MP4 recording: its alt text and its path.
VIDEO_IMAGE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+\.mp4)\)")


def video_markup(page, match):
    """Turn an MP4 image into a looping video that opens enlarged on click, like the images.

    @param page: The page the image is on.
    @param match: The matched MP4 image.
    @returns: The video and its lightbox link as HTML.
    """
    # MkDocs rewrites image paths for the page's URL but not paths in raw HTML, so resolve it here.
    alt, path = html.escape(match.group(1)), match.group(2)
    target = posixpath.normpath(posixpath.join(posixpath.dirname(page.file.src_uri), path))
    src = get_relative_url(target, page.url)

    # The lightbox shows a copy of the element the link points to, so the video needs an id.
    video_id = PurePosixPath(path).stem + "-video"

    return (
        f'<a class="glightbox" href="#{video_id}" data-type="inline" data-width="90vw" data-height="auto">'
        f'<video id="{video_id}" src="{src}" autoplay loop muted playsinline aria-label="{alt}"></video>'
        "</a>"
    )


def on_page_markdown(markdown, page, **_):
    """Remove the manual table of contents and turn MP4 images into videos.

    @param markdown: Page source.
    @param page: The page being built.
    @returns: Page source without the manual table of contents and with videos in place of MP4 images.
    """
    # The theme renders its own table of contents.
    markdown = MANUAL_TOC.sub("", markdown)

    # Browsers do not play an MP4 through an image tag.
    return VIDEO_IMAGE.sub(partial(video_markup, page), markdown)
