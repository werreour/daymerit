# Calendar labels

`calendar-cjk.ttf` is a static weight 400 subset of [Noto Sans JP](https://github.com/google/fonts/tree/main/ofl/notosansjp) for the shared characters used in Chinese and Japanese chart labels. The [SIL Open Font License](OFL.txt) is also embedded in the font. Only the server renderer loads it.

To reproduce the subset, use the [variable font](https://raw.githubusercontent.com/google/fonts/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf) as `font.ttf` (SHA-256 `c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f`) with the original upstream OFL.txt, FontTools 4.69.1.

```python
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools import subset
f=TTFont("font.ttf",recalcTimestamp=False)
instantiateVariableFont(f,{"wght":400},inplace=True,updateFontNames=True)
o=subset.Options()
o.name_IDs += [13,14]
s=subset.Subsetter(options=o)
text="年月日火水木金土周一二三四五六～"
s.populate(text=text)
s.subset(f)
assert all(ord(c) in f.getBestCmap() for c in text)
f['name'].setName(open("OFL.txt").read(),13,3,1,1033)
f.save('calendar-cjk.ttf')
```
