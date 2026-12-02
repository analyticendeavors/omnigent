"""Cap on a Claude, Kimi or Devin permission preview, and the flag for a cut one.

The route stamps ``content_truncated`` so the web never guesses from a failed parse.
"""

AE_PERMISSION_PREVIEW_CAP = 16_384


def ae_cut_preview(text: str, cap: int = AE_PERMISSION_PREVIEW_CAP) -> tuple[str, bool]:
    """Return the preview and whether it was cut at ``cap`` (other harnesses pass their own)."""
    if len(text) <= cap:
        return text, False
    return text[:cap], True
