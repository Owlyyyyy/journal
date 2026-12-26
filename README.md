# Journal blog

A blog that looks like a ring-bound journal. It builds to plain files, so any static host can serve it.

## See it

Open `site/index.html`. Everything is already built. Running Python and loading Wikipedia need an internet connection.

## Write

You need [Node.js](https://nodejs.org) 20.11 or newer. In this folder, once:

```
npm install
```

Then, whenever you want to write:

```
npm start
```

On Windows you can double-click **Start journal** instead of both. That opens the writing desk at http://localhost:4000/admin. Start an article, fill in the details, and watch the page beside it. Everything saves by itself. New articles are drafts until you choose **On the site**. When you are ready, press **Build the site** and upload what is inside `site/`.

The desk runs on your computer only. It has no password because nobody else can reach it, and it is never part of the site you upload. Deleted articles go to the `trash` folder.

You can also work with the files directly:

```
npm run dev                # the same, without opening a browser
npm run new "My title"     # starts posts/my-title.md as a draft
npm run build              # writes the finished site to site/
```

It restarts itself when `build.mjs` or `site.config.mjs` changes.

| Where | What |
| --- | --- |
| `site.config.mjs` | Name, description, web address |
| `home.md` | The front page: your introduction, plus any lists of your own under `##` headings |
| `posts/` | One Markdown file per entry |
| `static/img/` | Pictures |
| `src/journal.css` | The look. Colours and lettering are at the top. `--paper` is the page colour, `--body` the handwriting |
| `src/journal.js` | Windows and contents list |
| `src/admin.*` | The writing desk |
| `src/pen.js` | The pen readers write with |
| `src/sandbox.js` | Code editor, runners and tests |

`posts/how-this-journal-works.md` shows how to write every feature.

The journal's name and the line under it can be changed in the writing desk, under Front page. What is written there wins over `site.config.mjs`.

The front page's picture is chosen in the writing desk, under Front page: the newest article's, a particular article's, one of your own, or none. It is kept in a small `---` block at the top of `home.md`.

The front page builds its index from the entries. `topic: Programs` files an entry under that heading, and `notable: true` also lists it under Notable. Set the order of topics in `site.config.mjs`.

The top of an entry takes `title`, `date`, `topic`, `notable`, `description`, `image`, `imageAlt`, `imageCaption`, `imageStyle`, `toc: false` and `draft: true`. Drafts show in the writing desk and are left out of `npm run build`.

Readers can change the handwriting with the Lettering menu. To drop the menu, remove `handSwitch` from the pages in `build.mjs`.

## Marking words

`**bold**`, `*underlined in black*`, `++underlined in red++`, `==ringed in red==`. The writing desk has buttons for all of them.

## Pictures

In the writing desk's preview, or on the pages at http://localhost:4000 while it is running:

- Drop an image file on the page to add it. It is copied to `static/img`.
- Click a picture, then drag it to move it, pull the square to resize it, or the circle to tilt it.
- The menu above it chooses left, right, its own line, or anywhere.

Changes are saved into the Markdown file. You can also write them yourself:

`![Caption](photo.jpg){right 40% x=20 y=-30 tilt=5}`

The opening picture takes the same settings on an `imageStyle:` line. On phones every picture goes on its own line. Photos added through the desk or by dropping them on a page are shrunk, and hidden data such as where they were taken is removed. Files you copy into `static/img` yourself stay as they are there, but the copies in the finished site are cleaned the same way. Pictures that no finished article uses are not put in the site at all.

To make the paper more or less worn, change `--wear` at the top of `src/journal.css`. `0%` is clean.

## Equations

Write LaTeX as `$...$` in a line or `$$...$$` on its own. A mistake stops the build and names the entry. [KaTeX](https://katex.org/docs/supported.html) lists what it supports. To print a dollar sign that gets mistaken for maths, write `\$`.

## The pen

Readers can click the red pen on the left page and write on an article: circle, underline, scribble in the margin. Their marks are kept in their own browser, one set for each article. You don't see them, and neither do other readers.

## Put it online

Upload the contents of `site/` to any static host. On Netlify, Cloudflare Pages or Vercel, use `npm run build` as the build command and `site` as the output folder.

## Keeping it safe

There is no server, database or login online, so there is little to attack. On top of that:

- Every page tells the browser which scripts it may run. A `<script>` typed or pasted into an article will not run. Embedded frames (`<iframe>`) do.
- `site/_headers` adds protections only a web host can give. Netlify and Cloudflare Pages use it. GitHub Pages ignores it.
- The writing desk answers only on your own computer. Don't put it online or open port 4000.
- Turn on two-step sign-in where you host the site. That account is the one thing worth stealing.

## Limits worth knowing

- **Some sites can't be shown in a window.** Google, GitHub, most newspapers and others tell browsers not to. The build visits each outside link and records this in `links.json`. For those sites the window shows the page's title and description, with a link. Run `npm run build -- --check-links` to check them all again.
- **The sandbox runs in the reader's browser**, so it needs no server, but it covers Python and JavaScript only. Languages like C++ or Java need a server that runs code safely.
- **Hidden tests aren't secret.** They are in the page source.
