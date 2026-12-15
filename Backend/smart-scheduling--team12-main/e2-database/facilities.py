"""Shared normalization for requested equipment and stored resource facilities."""
import re

_ALIASES = {
    "computer": "computer", "computers": "computer",
    "microphone": "microphone", "microphones": "microphone",
    "projector": "projector", "projectors": "projector",
    "speaker": "speaker", "speakers": "speaker",
    "stage": "stage", "stages": "stage", "audio": "audio",
}

def normalize_facility(value):
    normalized = re.sub(r"\s+", " ", str(value or "").strip().casefold())
    return _ALIASES.get(normalized, normalized)

def normalize_facilities(values):
    if values is None:
        return set()
    if isinstance(values, str):
        values = values.split(",")
    return {name for value in values if (name := normalize_facility(value))}

def clean_facilities(values):
    """Normalize presentation/storage casing and spacing without changing number."""
    if values is None:
        return set()
    if isinstance(values, str):
        values = values.split(",")
    return {re.sub(r"\s+", " ", str(value or "").strip().casefold())
            for value in values if str(value or "").strip()}


def parse_requirements(value, catalog):
    """Parse a list against known names, retaining unknown phrases for validation.

    Commas and the word "and" delimit lists. Whitespace alone separates only
    when it allows multiple catalog matches, so catalog names may contain spaces.
    """
    if value is None or value == "":
        return [], []
    names = {}
    for item in catalog:
        text = re.sub(r"\s+", " ", str(item or "").strip().casefold())
        if text:
            names.setdefault(tuple(normalize_facility(word) for word in text.split()), normalize_facility(text))
    # Stable longest-first matching handles names such as "display board".
    known = sorted(names, key=lambda parts: (-len(parts), parts))
    raw_parts = value if not isinstance(value, str) else value.split(",")
    requirements, unknown = [], []
    for part in raw_parts:
        raw_words = re.findall(r"[\w-]+", str(part).casefold())
        words = [normalize_facility(word) for word in raw_words]
        if not words:
            continue
        i = 0
        unmatched = []
        while i < len(words):
            match = next((candidate for candidate in known
                          if tuple(words[i:i + len(candidate)]) == candidate), None)
            if match:
                if unmatched:
                    unknown.append(" ".join(unmatched)); unmatched = []
                requirements.append(names[match])
                i += len(match)
            elif words[i] == "and":
                if unmatched:
                    unknown.append(" ".join(unmatched)); unmatched = []
                i += 1
            else:
                unmatched.append(raw_words[i]); i += 1
        if unmatched:
            unknown.append(" ".join(unmatched))
    return list(dict.fromkeys(requirements)), list(dict.fromkeys(unknown))
