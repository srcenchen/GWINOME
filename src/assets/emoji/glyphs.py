"""Simple 20-unit monochrome toolbar outlines."""
from pathlib import Path
d=Path(__file__).resolve().parents[2]/'extensions/taskbar/icons/express'
d.mkdir(exist_ok=True)
icons={
'home':'M8 3H4Q2 3 2 5V16Q2 18 4 18H15Q17 18 17 16V12 M14 10L9.6 5.7C7.3 2.8 11.2.5 14 3.8C16.8.5 20.8 2.8 18.4 5.7Z',
'smile':'M18.5 10a8.5 8.5 0 1 1-17 0a8.5 8.5 0 1 1 17 0M6.8 8v.7M13.2 8v.7M6.6 12c1.6 3 5.3 3 6.8 0',
'gif':'M3 3.7H17Q19 3.7 19 5.7V14.3Q19 16.3 17 16.3H3Q1 16.3 1 14.3V5.7Q1 3.7 3 3.7M8 7.5C3.2 5 2.7 15 8 12.5V10.3H6.7M10.6 7V13M13.4 13V7H16.5M13.4 10H16',
'face':'M3 6.2v.7M3 12.8v.7M7.5 10H12M14 2Q22 10 14 18',
'symbol':'M2 2l6 6M3 8l5-5M2.5 14h6M5.5 11v6M12 12L18 18M18 12l-6 6M13 2L12 7Q12 9 14 9Q17 9 18 2M17.4 5.6l-.5 2.2q0 1.5 1 1',
'clip':'M7 3H5Q3.5 3 3.5 5V16Q3.5 18 5.5 18H14.5Q16.5 18 16.5 16V5Q16.5 3 15 3H13M7 2H13V5H7ZM7 9H13M7 12.5H12',
'search':'M14.5 8.5a6 6 0 1 1-12 0a6 6 0 1 1 12 0M13 13l5 5',
'close':'M4 4L16 16M16 4L4 16','right':'M7 4L13 10L7 16',
'pin':'M10 2l8 8M11 3L6 7H3L13 17V14L17 9M8 12l-6 6',
'unpin':'M2 2L18 18M10 2l8 8M11 3L9 5M6 7H3L13 17V14M17 9l-2 2M8 12l-6 6',
'trash':'M2 5H18M8 2h4l1.5 3M5 5l1 13h8l1-13M8.5 8v7M11.5 8v7',
'copy':'M7 3h9q1 0 1 1v9M4 6h9v12H3V7q0-1 1-1Z',
'more':'M3 10h.5M9.8 10h.5M16.4 10h.5',
}
for key,path in icons.items():
    paint='#21242a'
    path=path.replace(' M14 10','"/><path fill="#21242a" d="M14 10')
    w=2 if key=='more' else 1.35
    (d/(key+'.svg')).write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><g fill="none" stroke="{paint}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"><path d="{path}"/></g></svg>\n')
