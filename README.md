<div align="center">

# 🌍 Globo Vivo

**A live, interactive globe as your GNOME desktop wallpaper**

Real day and night · live weather and extreme events · submarine internet cables ·
the headline of the day in every country · the top 10 stories of the world

[![GNOME Shell](https://img.shields.io/badge/GNOME_Shell-50%20%7C%2051-4A86CF?logo=gnome&logoColor=white)](https://extensions.gnome.org)
[![License](https://img.shields.io/badge/license-GPL--2.0-blue)](LICENSE)
[![Languages](https://img.shields.io/badge/languages-6-green)](#languages)

<img src="screenshot.png" alt="Globo Vivo on the desktop: the globe with day and night, clouds, submarine cables and the top 10 world headlines" width="100%">

</div>


- **Real day and night**: the lighting follows the actual position of the Sun.
- **Weather right now**: clouds, rain, snow and storms from [Open-Meteo](https://open-meteo.com), plus extreme events placed where they are measured (tropical cyclones, thunderstorms, severe thunderstorms, windstorms, blizzards, intense rain, extreme heat and cold) with details on hover and an icon legend.
- **The headline of the day in every country**: click a country to read its main story, chosen by consensus across Google News editions, the country's own press, Bing News and GDELT, translated when it is in another language (and, with a Gemini key, rewritten naturally by AI).
- **Top 10 stories of the world** next to the globe, ranked by how many outlets from how many regions feature them. Hover over a story to fly the globe to its country.
- **Submarine internet cables**: the routes of the cables that carry the internet between continents, from the [TeleGeography Submarine Cable Map](https://www.submarinecablemap.com). Hover over a cable to see its name; click it to see the companies that own it, who built it, where it lands (country by country) and since when it works.
- **Country search**: type a country's name (in your language, in English, native, its code or a common nickname) in the bar at the top and press Enter.
- **Favorites**: right-click a country to follow it; its headline appears in the top bar menu.
- **AI context (optional)**: explains the background of a story with Google Gemini, using your own free API key, stored in the GNOME keyring when available. If the keyring cannot store it, preferences warn you that the key is saved in plain text in GSettings.
- **Your language, country and time zone**: a short introduction asks for them on first use. Local times are compared with yours, in 12 or 24 hours as set in GNOME.

Requires GNOME Shell 50 or 51.

## Languages

English, Português (Brasil), Español, Français, Deutsch and Русский. The language follows the system by default and can be changed in the introduction or in the preferences; it applies to the interface, the headlines, the country names and the AI context.

### Translating

Texts are in English in the code and use gettext. To update the template and the translations after changing a text:

```sh
xgettext -L JavaScript --from-code=UTF-8 --keyword=_ --keyword=ngettext:1,2 --keyword=N_ \
    --add-comments=Translators -o po/globo-vivo.pot *.js
for f in po/*.po; do msgmerge -U --backup=none "$f" po/globo-vivo.pot; done
./po/compile.sh   # builds locale/<language>/LC_MESSAGES/globo-vivo.mo
```

Placeholders in braces (`{country}`, `{n}`) must be kept in translations. To add a language, copy `po/globo-vivo.pot` to `po/<code>.po`, translate it, and add the language to `LANGUAGES` and the plural rule to `PLURALS` in `i18n.js`.

## Network use and privacy

Globo Vivo only contacts the network for what you see:

| Service | What for | What is sent |
|---|---|---|
| Google News, Bing News, GDELT, the RSS feeds of the newsrooms listed in the preferences | Headlines | Country and language searches |
| Open-Meteo | Weather and extreme events | Coordinates of a fixed world grid, of a finer sample around each extreme event, and of a country when you open it |
| The story's image server, the article page or Bing News | The photo of a story, only when you open it (can be turned off) | A request for the image, the article page (only its header is read) or a Bing News search for the headline |
| TeleGeography Submarine Cable Map | Cable routes (once a month, about 750 KB) and a cable's details (only when you click it) | Nothing but the request for the public map or for that cable |
| Google Translate, MyMemory | Translating a headline in another language | The headline |
| Google Gemini API (only if you add a key) | AI context, only when you ask; more natural headline translations (can be turned off) | For the context: the headline, related headlines and summaries, country, outlet and date. For translations: the headlines and their country |

No account, analytics or personal data. Headlines, translations, weather, cable routes and details, contexts and reduced story photos (at most 80) are cached in `~/.cache/globo-vivo`. Background updates pause while the screen is locked or the globe is covered; on metered connections, favorites are not fetched in the background and the world headlines refresh three times less often.

## Development

- `testes/*.test.mjs`: logic tests, run with Node (`node testes/idiomas.test.mjs`).
- `testes/*.test.js`: GJS tests (`GSETTINGS_BACKEND=memory gjs -m testes/config.test.js`).
- `testes/instalador.test.sh`: tests for the personal installer script.
- `testes/simulador/`: the whole extension and the network client running in Node against a fake GNOME Shell with a controlled clock (`node --import ./testes/simulador/loader.mjs testes/simulador/ciclo.test.mjs`).
- Diagnostics: unexpected errors are logged once each; set `GLOBO_VIVO_DEBUG=1` in the session environment for detailed logs (sources, weather, keyring).

## License

GPL-2.0-or-later. See `LICENSE`. Country borders come from Natural Earth 1:110m (public domain). Submarine cable data is not included in the extension: it is read at run time from TeleGeography's public map and remains theirs (credited in the cable card). Flags are from [flag-icons](https://github.com/lipis/flag-icons) (MIT; the license is in `flags/`).
