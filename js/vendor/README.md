# Vendored libraries

- `anthropic-sdk.js`: the official Anthropic TypeScript SDK (`@anthropic-ai/sdk` 1.22.0, MIT licence,
  https://github.com/anthropics/anthropic-sdk-typescript), bundled for the browser with esbuild:

      echo "import Anthropic from '@anthropic-ai/sdk'; window.Anthropic = Anthropic;" > entry.js
      npx esbuild entry.js --bundle --minify --format=iife --target=es2020 --outfile=anthropic-sdk.js

  It exposes `window.Anthropic`. The app has no build step; this file is checked in as is.
