"""Generate matching caption glyphs with a single logical pixel stroke."""
from pathlib import Path
root=Path(__file__).resolve().parent
glyphs={
    'close':'M3.5 3.5L12.5 12.5M3.5 12.5L12.5 3.5',
    'minimize':'M3.5 8.5H12.5',
    'maximize':'M5.1 3.5H10.9Q12.5 3.5 12.5 5.1V10.9Q12.5 12.5 10.9 12.5H5.1Q3.5 12.5 3.5 10.9V5.1Q3.5 3.5 5.1 3.5Z',
    'restore':'M5 5.5H9Q10.5 5.5 10.5 7V11Q10.5 12.5 9 12.5H5Q3.5 12.5 3.5 11V7Q3.5 5.5 5 5.5Z M5.5 5Q5.5 3.5 7 3.5H11Q12.5 3.5 12.5 5V9Q12.5 10.5 11 10.5',
}
# GTK recolors filled paths. Round outlines expanded into paths keep their
# counters and end caps when symbolic SVG strokes are stripped by GTK.
shapes={
    'close':'M3.15 3.85A.5.5 0 1 1 3.85 3.15L8 7.3L12.15 3.15A.5.5 0 1 1 12.85 3.85L8.7 8L12.85 12.15A.5.5 0 1 1 12.15 12.85L8 8.7L3.85 12.85A.5.5 0 1 1 3.15 12.15L7.3 8Z',
    'minimize':'M3.5 8H12.5A.5.5 0 1 1 12.5 9H3.5A.5.5 0 1 1 3.5 8Z',
    'maximize':'M5 3H11Q13 3 13 5V11Q13 13 11 13H5Q3 13 3 11V5Q3 3 5 3ZM5 4Q4 4 4 5V11Q4 12 5 12H11Q12 12 12 11V5Q12 4 11 4Z',
    'restore':'M5 5H9Q11 5 11 7V11Q11 13 9 13H5Q3 13 3 11V7Q3 5 5 5ZM5 6Q4 6 4 7V11Q4 12 5 12H9Q10 12 10 11V7Q10 6 9 6ZM5 5Q5 3 7 3H11Q13 3 13 5V9Q13 11 11 11V10Q12 10 12 9V5Q12 4 11 4H7Q6 4 6 5Z',
}
for name,data in shapes.items():
    (root/(name+'-symbolic.svg')).write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path fill="#2e3436" fill-rule="evenodd" d="{data}"/></svg>\n')
for version,sel in [(3,'headerbar button.titlebutton'),(4,'windowcontrols button')]:
    a=sel+' > image'
    css='/* Window decoration. Do not affect popovers or buttons in the toolbar. */\n'
    if version==4:
        css+='''window.csd:not(.maximized):not(.fullscreen):not(.tiled) {
  box-shadow: 0 6px 18px 1px rgba(0,0,0,0.15); outline: none;
}
window.csd:backdrop:not(.maximized):not(.fullscreen):not(.tiled) {
  box-shadow: 0 4px 14px 0 rgba(0,0,0,0.10); outline: none;
}
windowcontrols.end { border-spacing:0; padding:0; margin:0 -5px 0 4px; }
'''
    else:
        css+='''window.csd:not(.maximized):not(.fullscreen):not(.tiled) decoration {
  box-shadow: 0 6px 18px 1px rgba(0,0,0,0.15); border:none; outline:none;
}
'''
    css+=f'''{sel}, {sel}:backdrop, {sel}:focus {{
  background: transparent; box-shadow:none; border:none; border-radius:5px;
  min-width:46px; min-height:32px; padding:0; margin:0; transition: background-color 110ms cubic-bezier(.16,.84,.22,1), color 85ms ease-out;
}}
{a}, {sel}:hover > image, {sel}:active > image, {sel}:backdrop > image {{
  border-radius:0; background:transparent; padding:0; margin:0; border:none;
  box-shadow:none; opacity:0; min-height:16px; min-width:16px;
}}
{sel}:hover {{ background-color:alpha(currentColor,0.07); }}
{sel}:active {{ background-color:alpha(currentColor,0.04); }}
{sel}.close:hover {{ color:white; background-color:#c42b1c; }}
{sel}.close:active {{ color:white; background-color:#ae281b; }}
{sel}.close:hover > image {{ color:white; }}
'''
    for name in glyphs:
        target='window.maximized '+sel+'.maximize' if name=='restore' else sel+'.'+name
        css+=f'{target}, {target}:hover, {target}:active, {target}:backdrop {{ background-image:-gtk-recolor(url("lights/{name}-symbolic.svg")); background-repeat:no-repeat; background-position:center; background-size:16px 16px; }}\n'
    css+=(root/('surfaces'+str(version)+'.css')).read_text()
    if version==4:css+='\n'+(root/'controls4.css').read_text()
    (root/('gtk'+str(version)+'.css')).write_text(css)
css='''/* Keep platform order and native handling of restore and maximize. */
.titlebar-buttonbox { gap:0 !important; padding:0 !important; margin:0 !important; }
.titlebar-buttonbox .titlebar-button {
  appearance:none !important; padding:0 !important; margin:0 !important;
  width:46px !important; min-width:46px !important; border:0 !important;
  border-radius:5px !important; color:inherit !important; background:transparent !important;
  transition:background-color 110ms cubic-bezier(.16,.84,.22,1),color 85ms ease-out !important;
}
.titlebar-buttonbox .titlebar-button:hover { background:color-mix(in srgb,currentColor 8%,transparent) !important; }
.titlebar-buttonbox .titlebar-close:hover { background:#c42b1c !important; color:white !important; }
.titlebar-buttonbox .titlebar-close:active { background:#ae281b !important; }
.titlebar-buttonbox .titlebar-button > .toolbarbutton-icon {
  appearance:none !important; width:16px !important; height:16px !important;
  margin:auto !important; padding:0 !important; opacity:1 !important; background:currentColor !important;
  list-style-image:none !important;
}
'''
for name,path in glyphs.items():
    key=dict(close='close',minimize='min',maximize='max',restore='restore')[name]
    svg=f"""<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'><path d='{path}' fill='none' stroke='black' stroke-linecap='round' stroke-linejoin='round'/></svg>"""
    css+=f'.titlebar-buttonbox .titlebar-{key} > .toolbarbutton-icon {{mask:url("data:image/svg+xml,{svg}") center no-repeat !important;}}\n'
(root/'userChrome.css').write_text(css+(root/'firefox-motion.css').read_text()+(root/'firefox-tabs.css').read_text())
