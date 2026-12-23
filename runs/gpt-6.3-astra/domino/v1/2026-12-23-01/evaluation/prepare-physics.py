from pathlib import Path
import re,sys
s=Path(sys.argv[1]).read_text();s=re.findall(r'<script[^>]*>(.*?)</script>',s,re.S)[-1]
i=s.index('var RI=C=>document.getElementById(C)')
p=s[:i].lstrip();Path(__file__).with_name('physics-original-prefix.mjs').write_text('const exported='+p+';return {Na,Fa,nC};})();\nexport const {Na:init,Fa:build,nC:R}=exported;\n')
