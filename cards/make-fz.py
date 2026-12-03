import re,sys
FR='''<defs><linearGradient id="fzsteel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b9bec4"/><stop offset=".35" stop-color="#6e747b"/><stop offset=".55" stop-color="#9aa0a7"/><stop offset="1" stop-color="#3e4349"/></linearGradient>
<radialGradient id="fzriv" cx=".35" cy=".35" r=".7"><stop offset="0" stop-color="#eef0f2"/><stop offset=".45" stop-color="#8d939a"/><stop offset="1" stop-color="#2c3035"/></radialGradient>
<linearGradient id="fzdark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5a5e63"/><stop offset=".5" stop-color="#2e3136"/><stop offset="1" stop-color="#1a1c1f"/></linearGradient>
<filter id="fzham" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 .5  0 0 0 0 .52  0 0 0 0 .55  0 0 0 -1.6 1.25"/><feComposite in2="SourceGraphic" operator="in"/><feBlend in="SourceGraphic" mode="multiply"/></filter></defs>
<g filter="url(#fzham)"><path fill-rule="evenodd" d="M36 0H564A36 36 0 0 1 600 36V804A36 36 0 0 1 564 840H36A36 36 0 0 1 0 804V36A36 36 0 0 1 36 0ZM42 26H558A16 16 0 0 1 574 42V798A16 16 0 0 1 558 814H42A16 16 0 0 1 26 798V42A16 16 0 0 1 42 26Z" fill="url(#fzdark)"/></g>
<rect x="1.5" y="1.5" width="597" height="837" rx="35" fill="none" stroke="#7d8287" stroke-width="3"/><rect x="26" y="26" width="548" height="788" rx="16" fill="none" stroke="#0e0f11" stroke-width="4"/>
<g transform="translate(300 814)"><rect x="-96" y="-22" width="192" height="44" rx="8" fill="url(#fzsteel)" stroke="#24282c" stroke-width="3"/><circle cx="-80" cy="0" r="5" fill="url(#fzriv)"/><circle cx="80" cy="0" r="5" fill="url(#fzriv)"/><text y="9" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="24" letter-spacing="4" fill="#24282c">FATIGUE</text></g>
'''
src,dst=sys.argv[1:3]; s=open(src).read(); i=s.rfind('</svg>'); open(dst,'w').write(s[:i]+FR+s[i:])
