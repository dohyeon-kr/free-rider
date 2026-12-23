"""Cut the Pretendard variable font down to what the app needs.

python3 -m venv venv && venv/bin/pip install fonttools brotli
venv/bin/python scripts/subset-korean-font.py PretendardVariable.woff2 src/assets/fonts

Two files come out. The first has the 2,350 everyday syllables and symbols; the second has
the other 8,822, so every modern Hangul syllable is covered but rarely read from disk.
Pretendard is a reserved font name, so the changed files carry another one (OFL 1.1, rule 3).
"""
import sys
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

NAME = "Free Rider Sans KR"
HANGUL = set(range(0xAC00, 0xD7A4))
# KS X 1001: rows B0 to C8 of EUC-KR.
EVERYDAY = {ord(bytes([row, cell]).decode("euc-kr")) for row in range(0xB0, 0xC9) for cell in range(0xA1, 0xFF)}
# Latin is here for what Geist leaves out, such as accents and arrows.
OTHER = {
    *range(0x20, 0x7F), *range(0xA0, 0x180), *range(0x2010, 0x2040), *range(0x2190, 0x219A),
    *range(0x3000, 0x3020), *range(0x3130, 0x3190), *range(0xFF01, 0xFF5F),
    *map(ord, "⌘⌃⌥⇧↵₩€™■▲▶▼○●★✓"),
}


def cut(source, target, characters, name):
    font = TTFont(source, lazy=False)
    options = Options(layout_features=["kern", "ccmp", "locl", "mark", "mkmk", "tnum"], hinting=False, notdef_outline=True)
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=characters)
    subsetter.subset(font)
    font = instantiateVariableFont(font, {"wght": (400, 400, 600)})  # The app uses 400 to 600.
    for record in list(font["name"].names):
        if record.nameID in (1, 4, 16):
            font["name"].setName(name, record.nameID, record.platformID, record.platEncID, record.langID)
        elif record.nameID in (3, 6, 25):
            font["name"].setName(name.replace(" ", ""), record.nameID, record.platformID, record.platEncID, record.langID)
    font.flavor = "woff2"
    font.save(target)
    print(target, Path(target).stat().st_size, len(font.getBestCmap()))


if __name__ == "__main__":
    source, folder = sys.argv[1], Path(sys.argv[2])
    cut(source, folder / "free-rider-sans-kr.woff2", EVERYDAY | OTHER, NAME)
    cut(source, folder / "free-rider-sans-kr-rare.woff2", HANGUL - EVERYDAY, NAME + " Rare")
