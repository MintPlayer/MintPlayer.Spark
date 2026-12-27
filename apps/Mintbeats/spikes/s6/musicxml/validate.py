"""python -I validate.py <xsd dir> <folder of .musicxml>: check our export against the MusicXML 4.0 schema.

The xsd dir holds musicxml.xsd, xml.xsd and xlink.xsd from github.com/w3c/musicxml (schema/). Needs lxml.
"""
import collections
import pathlib
import re
import sys

from lxml import etree

xsd_dir = pathlib.Path(sys.argv[1]).resolve()


class Local(etree.Resolver):
    """The schema imports xml.xsd and xlink.xsd by URL: take the local copies."""

    def resolve(self, url, public_id, context):
        return self.resolve_filename(str(xsd_dir / url.rsplit("/", 1)[-1]), context)


parser = etree.XMLParser()
parser.resolvers.add(Local())
schema = etree.XMLSchema(etree.parse(str(xsd_dir / "musicxml.xsd"), parser))

valid = total = 0
errors = collections.Counter()
for file in sorted(pathlib.Path(sys.argv[2]).glob("*.musicxml")):
    total += 1
    if schema.validate(etree.parse(str(file))):
        valid += 1
    else:
        errors[re.sub(r"'[^']*'", "'…'", schema.error_log[0].message)[:160]] += 1
print(f"{valid}/{total} exports are valid MusicXML 4.0")
for message, count in errors.most_common(8):
    print(count, message)
