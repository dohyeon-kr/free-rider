# Display font

The landing headings, the road title and the signs use [Black Han Sans](https://github.com/zesstype/Black-Han-Sans)
(SIL Open Font License 1.1, copy in `public/fonts/BlackHanSans-OFL.txt`). The site serves a WOFF2 subset
holding only the characters in the `display` strings of `landing-copy.mjs`. Body text uses system fonts.

After adding a character to a `display` string, rebuild the subset from the original TTF:

```sh
npm install --no-save subset-font
node fonts/build-display-font.mjs path/to/BlackHanSans-Regular.ttf
```

`tests/landing.test.mjs` fails when the subset is missing a character.
