"""Writes shared/themes.json and shared/wallpapers.json. Edit the tables here, then run this file."""
import json, pathlib
ROOT = pathlib.Path(__file__).parent.parent / 'shared'

# id, name, accent, accent2, tint, text, tone, material, radius, display face, clock, dock, notch, effect, companion
T = [
 ('crimson-forest', 'Crimson Forest', '#ff5c7a', '#ffb3a7', '#2a0a16', '#ffe9ea', 'dark', 'smoked', 18, 'lexend', 'dots', 'capsule', 'capsule', 'leaves', 'ink'),
 ('peach-mist', 'Peach Mist', '#c8553f', '#7a4640', '#fff0e6', '#4a2622', 'light', 'light', 26, 'fraunces', 'serif', 'capsule', 'drop', 'none', 'shiba'),
 ('neon-rain', 'Neon Rain', '#ff3d94', '#2ee6f6', '#120a26', '#f5ecff', 'dark', 'dark', 8, 'pixel', 'pixel', 'slab', 'bar', 'rain', 'slime'),
 ('pink-sunset', 'Pink Sunset', '#ff8fa8', '#9cc8ff', '#1c2f57', '#fff3f6', 'dark', 'clear', 16, 'wide', 'day', 'split', 'capsule', 'none', 'fox'),
 ('snowfall', 'Snowfall', '#2f6ea8', '#8b5a48', '#f3f8ff', '#1f3650', 'light', 'frosted', 22, 'lexend', 'thin', 'capsule', 'drop', 'snow', 'penguin'),
 ('old-roses', 'Old Roses', '#e79a8c', '#c9a36a', '#2b1114', '#fbe9df', 'dark', 'solid', 4, 'fraunces', 'serif', 'slab', 'bar', 'none', 'ink'),
 ('violet-hour', 'Violet Hour', '#c77dff', '#ff9ec7', '#21153f', '#f7f0ff', 'dark', 'frosted', 18, 'lexend', 'thin', 'capsule', 'drop', 'petals', 'calico'),
 ('deep-space', 'Deep Space', '#7fb4ff', '#d9e6ff', '#060a1a', '#e8f0ff', 'dark', 'metallic', 12, 'wide', 'wide', 'slab', 'capsule', 'stars', 'robot'),
 ('rainy-evening', 'Rainy Evening', '#ffb562', '#9ab8dc', '#151d2b', '#f2ece2', 'dark', 'acrylic', 14, 'lexend', 'stack', 'capsule', 'drop', 'rain', 'frog'),
 ('midnight-city', 'Midnight City', '#ffcf86', '#8fa8ff', '#0b1130', '#eef1ff', 'dark', 'dark', 10, 'wide', 'wide', 'split', 'bar', 'none', 'raven'),
 ('sakura-dreams', 'Sakura Dreams', '#d9487f', '#4b8fc4', '#fff3f8', '#58263c', 'light', 'soft', 28, 'lexend', 'stack', 'capsule', 'drop', 'petals', 'bunny'),
 ('ocean-glass', 'Ocean Glass', '#0b7f93', '#e07a4c', '#e8fbfb', '#0c3f4c', 'light', 'clear', 24, 'lexend', 'thin', 'capsule', 'capsule', 'none', 'axolotl'),
 ('autumn-leaves', 'Autumn Leaves', '#ffab4a', '#e8693a', '#35200f', '#fff1de', 'dark', 'soft', 14, 'fraunces', 'serif', 'capsule', 'drop', 'leaves', 'redpanda'),
 ('lavender-skies', 'Lavender Skies', '#6d47c2', '#c2568e', '#f6f0ff', '#35235c', 'light', 'frosted', 24, 'lexend', 'day', 'capsule', 'drop', 'none', 'sheep'),
 ('cyber-night', 'Cyber Night', '#37e5ff', '#ff3d6a', '#050f28', '#dffaff', 'dark', 'dark', 2, 'pixel', 'dots', 'slab', 'bar', 'none', 'robot'),
 ('mountain-fog', 'Mountain Fog', '#9fd0bd', '#e0d8b8', '#1a2a28', '#edf4f0', 'dark', 'smoked', 10, 'lexend', 'day', 'split', 'capsule', 'fog', 'raven'),
 ('golden-hour', 'Golden Hour', '#a8560f', '#7d3f5c', '#fff2d6', '#47260c', 'light', 'acrylic', 20, 'fraunces', 'stack', 'capsule', 'drop', 'dust', 'duck'),
 ('moonlight-garden', 'Moonlight Garden', '#ffd28a', '#9cc4f5', '#0e1c33', '#eaf2ff', 'dark', 'frosted', 20, 'lexend', 'dots', 'capsule', 'drop', 'fireflies', 'owl'),
]
K = 'id name accent accent2 tint text tone material radius display clock dock notch effect companion'.split()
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
