"""Cap on a Claude, Kimi or Devin permission preview, and the flag for a cut one.

The route stamps ``content_truncated`` so the web never guesses from a failed parse.
"""

AE_PERMISSION_PREVIEW_CAP = 1_024


def ae_cut_preview(text: str) -> tuple[str, bool]:
    """Return the preview and whether it was cut at the cap."""
    if len(text) <= AE_PERMISSION_PREVIEW_CAP:
        return text, False
    return text[:AE_PERMISSION_PREVIEW_CAP], True
