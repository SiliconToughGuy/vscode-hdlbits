import json, subprocess, zipfile
from pathlib import Path

here = Path(__file__).resolve().parent
data = json.loads((here/'data.json').read_text('utf8'))
assert len(data['questions']) == len(set(data['ids'].values())) == 182
assert set(data['ids'].values()) == {q['key'] for q in data['questions']}
subprocess.run(['node', '-e', "require('esbuild').buildSync({entryPoints:['graph.js'],bundle:true,outfile:'chart.js'})"], cwd=here, check=True)
pkg=json.loads((here/'package.json').read_text('utf8'))
version=pkg['version']
with zipfile.ZipFile(here/'hdlbits.vsix','w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+''.join(f'<Default Extension="{ext}" ContentType="{mime}"/>' for ext,mime in dict(md='text/markdown',vsixmanifest='text/xml',js='application/javascript',json='application/json',svg='image/svg+xml',css='text/css',txt='text/plain',html='text/html',png='image/png',ttf='font/ttf').items())+'</Types>')
    z.writestr('extension.vsixmanifest',f"""<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="{pkg['name']}" Version="{version}" Publisher="{pkg['publisher']}"/><DisplayName>HDLBits for VS Code</DisplayName><Icon>extension/icon.png</Icon><Description xml:space="preserve">HDLBits Verilog practice</Description><Tags>verilog</Tags><Categories>Education</Categories><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="{pkg['engines']['vscode']}"/></Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/><Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png" Addressable="true"/><Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/readme.md" Addressable="true"/><Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/changelog.md" Addressable="true"/></Assets></PackageManifest>""")
    readme=(here/'README.md').read_text('utf8')
    for image in sorted((here/'docs/images').glob('*')):
        if image.suffix in ('.png','.svg') and image.name in readme:
            z.write(image,'extension/docs/images/'+image.name)
    z.writestr('extension/readme.md',readme.replace('](CHANGELOG.md)','](https://github.com/SiliconToughGuy/vscode-hdlbits/blob/main/CHANGELOG.md)'))
    z.write(here/'CHANGELOG.md','extension/changelog.md')
    manifest={k:v for k,v in pkg.items() if k not in ('scripts','devDependencies','private')}
    z.writestr('extension/package.json',json.dumps(manifest,ensure_ascii=False,indent=2))
    for name in 'icon.png icon.svg extension.js history.js guide.js calendar.js platform.js session.js configure.js bridge.js hdlbits.user.js data.json chart.js problem.js style.css'.split():
        z.write(here/name,'extension/'+name)
    runtime=here/'node_modules/playwright-core'
    for item in sorted(runtime.rglob('*')):
        if not item.is_file(): continue
        name=item.relative_to(runtime).as_posix()
        if name in ('NOTICE','LICENSE'): name+='.txt'
        if name.startswith('lib/') or name in ('NOTICE.txt','LICENSE.txt','ThirdPartyNotices.txt','index.js','package.json','browsers.json'):
            if item.suffix or name.endswith('.txt'):
                z.write(item,'extension/node_modules/playwright-core/'+name)
