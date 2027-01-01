"""Writes shared/themes.json and shared/wallpapers.json. Edit the tables here, then run this file."""
import json, pathlib
ROOT = pathlib.Path(__file__).parent.parent / 'shared'

# id, name, accent, accent2, tint, text, material, radius, effect, companion
T = [
 ('crimson-forest', 'Crimson Forest', '#ff6f8c', '#ffb3a7', '#45101f', '#fff0f1', 'clear', 16, 'leaves', 'ink'),
 ('peach-mist', 'Peach Mist', '#ffb896', '#ffd9c2', '#5c2230', '#fff3ec', 'frosted', 20, 'none', 'custard'),
 ('neon-rain', 'Neon Rain', '#ff5fa8', '#5fe3f0', '#1b1038', '#f8f0ff', 'dark', 14, 'rain', 'domino'),
 ('pink-sunset', 'Pink Sunset', '#ffa3b5', '#9cc8ff', '#4a1f45', '#fff3f6', 'clear', 18, 'none', 'calico'),
 ('snowfall', 'Snowfall', '#a9d3ee', '#f0c4a6', '#1f3c52', '#f4faff', 'frosted', 18, 'snow', 'smoke'),
 ('old-roses', 'Old Roses', '#f0aa9a', '#d9b57c', '#33181a', '#fdf0e8', 'smoked', 14, 'none', 'snow'),
 ('violet-hour', 'Violet Hour', '#cf92ff', '#ff9ec7', '#27183f', '#f9f4ff', 'frosted', 18, 'petals', 'calico'),
 ('deep-space', 'Deep Space', '#8fbcff', '#d9e6ff', '#0a1230', '#eef4ff', 'dark', 16, 'stars', 'snow'),
 ('rainy-evening', 'Rainy Evening', '#ffc27d', '#9ab8dc', '#1b232e', '#f8f3ea', 'acrylic', 16, 'rain', 'misty'),
 ('midnight-city', 'Midnight City', '#ffd596', '#9db2ff', '#101638', '#f2f4ff', 'dark', 16, 'none', 'oreo'),
 ('sakura-dreams', 'Sakura Dreams', '#ffadc9', '#a9d6f5', '#5a2244', '#fff2f7', 'soft', 22, 'petals', 'snow'),
 ('ocean-glass', 'Ocean Glass', '#8fe3ea', '#ffc2a0', '#0c414c', '#effdfd', 'clear', 20, 'none', 'latte'),
 ('autumn-leaves', 'Autumn Leaves', '#ffb765', '#f08a5c', '#3d2110', '#fff4e6', 'soft', 16, 'leaves', 'marmalade'),
 ('lavender-skies', 'Lavender Skies', '#cdb4ff', '#f5b3d2', '#38265f', '#f8f4ff', 'frosted', 20, 'none', 'ash'),
 ('cyber-night', 'Cyber Night', '#5ee6ff', '#ff7594', '#07162f', '#e9fbff', 'dark', 12, 'none', 'ember'),
 ('mountain-fog', 'Mountain Fog', '#aed8c7', '#e0d8b8', '#1d302d', '#f1f6f3', 'smoked', 16, 'fog', 'biscuit'),
 ('golden-hour', 'Golden Hour', '#ffc873', '#f2a58a', '#4a2a10', '#fff6e6', 'acrylic', 18, 'dust', 'tigger'),
 ('moonlight-garden', 'Moonlight Garden', '#ffd99c', '#9cc4f5', '#13233d', '#f0f6ff', 'frosted', 18, 'fireflies', 'cocoa'),
]
K = 'id name accent accent2 tint text material radius effect companion'.split()
themes = [dict(zip(K, t)) | {'wallpaper': t[0]} for t in T]

W = [
 ('violet-hour', 'Violet Hour', 'anime nature night lake'), ('crimson-forest', 'Crimson Forest', 'anime nature forest lake'),
 ('pink-sunset', 'Pink Sunset', 'anime nature lake sunset'), ('peach-mist', 'Peach Mist', 'nature minimal lake'),
 ('neon-rain', 'Neon Rain', 'city night rain anime'), ('cyber-night', 'Cyber Night', 'city night abstract'),
 ('snowfall', 'Snowfall', 'nature winter mountain'), ('old-roses', 'Old Roses', 'nature flowers'),
 ('deep-space', 'Deep Space', 'night space'), ('rainy-evening', 'Rainy Evening', 'atmospheric city rain night'),
 ('midnight-city', 'Midnight City', 'city night'), ('sakura-dreams', 'Sakura Dreams', 'anime nature flowers'),
 ('ocean-glass', 'Ocean Glass', 'nature sea'), ('autumn-leaves', 'Autumn Leaves', 'nature forest atmospheric'),
 ('lavender-skies', 'Lavender Skies', 'nature flowers'), ('mountain-fog', 'Mountain Fog', 'nature mountain atmospheric'),
 ('golden-hour', 'Golden Hour', 'nature sunset'), ('moonlight-garden', 'Moonlight Garden', 'anime nature night'),
 ('silk-waves', 'Silk Waves', 'abstract'), ('ember-silk', 'Ember Silk', 'abstract'),
 ('paper-dunes', 'Paper Dunes', 'minimal nature'), ('glass-garden', 'Glass Garden', 'abstract minimal'),
 ('aurora-night', 'Aurora Night', 'night nature winter'), ('bamboo-mist', 'Bamboo Mist', 'nature forest atmospheric minimal'),
 ('cloud-sea', 'Cloud Sea', 'nature mountain sunset atmospheric'), ('lighthouse', 'Last Light', 'sea sunset anime'),
]
walls = [{'id': i, 'title': t, 'tags': g.split()} for i, t, g in W]
assert len(themes) == 18 and len(walls) >= 26 and {t['wallpaper'] for t in themes} <= {w['id'] for w in walls}


def lum(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    c = [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c]
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]


for t in themes:  # Text and accents must stay readable on the panel tint.
    for k, need in (('text', 7), ('accent', 3.5)):
        a, b = sorted((lum(t[k]), lum(t['tint'])))
        assert (b + .05) / (a + .05) >= need, (t['id'], k, round((b + .05) / (a + .05), 2))
(ROOT / 'themes.json').write_text(json.dumps(themes, indent=1))
(ROOT / 'wallpapers.json').write_text(json.dumps(walls, indent=1))
print('ok')
