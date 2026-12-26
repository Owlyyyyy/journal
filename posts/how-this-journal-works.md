---
title: How this journal works
date: 2026-12-02
topic: Keeping notes
description: Everything an entry can do, shown on one page. Keep it as a reference, or delete it.
image: ../img/diner.jpg
imageAlt: Black and white screen photo of a man in a suit and tie leaning in to talk at a bar. The subtitle reads, Brother, I have been re-hymenated.
imageCaption: random image don't think too hard abt it
---

Each entry is one text file in the `posts` folder, written in Markdown. This one shows every feature.

## Links open in windows

Rest the pointer on a link and it opens in a small window. Move away and it closes.

- [Commonplace book](https://en.wikipedia.org/wiki/Commonplace_book) is a Wikipedia article, so it is reset to look like the rest of the journal.
- [Example Domain](https://example.com/) is any other site, shown as it is.
- [Croatoan](croatoan.md) is another entry in this journal.
- [Code you can run](#code-you-can-run) is a section further down this page.

To keep a window, press its pin, or just drag or resize it. You can keep as many open as you like. The three boxes in the corner fill the left half, the right half or the whole screen. Escape closes the front one.


## Contents

The list on the left page is made from the headings. To leave it out, put `toc: false` at the top of the file.

## Marks on the page

Two equals signs put a ==red ring== round something. Footnotes work the usual way.[^1]

> A quotation looks like a typed slip pasted in.

## Pictures

Put the file in `static/img`, then write its name where you want it. Add settings in curly brackets:

![](image-4.png){left 52.9% tilt=-2.88}

```markdown
![Left, 30%](cipher-disc.png){left 30%}
```

`left` and `right` let the writing go round the picture, as it does here. `line` gives it a line of its own, which is also what happens if you say nothing. `free` puts it anywhere, even over the writing.

The size can be `40%` of the page, `300px`, or `small`, `medium`, `large` or `full`. To nudge a picture, add `x=20` to push it right or `y=-30` to pull it up. `tilt=6` sets the angle. Leave that out and each one is stuck in slightly crooked by itself.

Two in the same paragraph stand side by side:





## Equations

Write LaTeX between dollar signs. One on each side keeps it in the line, like $e^{i\pi} + 1 = 0$. Two on each side give it a line of its own:

```latex
$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$
```

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

Prices such as $5 or $10 are left alone.

## Code you can run

Write `run` after the language and the block becomes a sandbox. It takes Python or JavaScript.

```javascript run
const days = ["Mon", "Tue", "Wed"];
console.log(days.map((d, i) => `${i + 1}. ${d}`).join("\n"));
```

Without `run` it is only a listing:

```python
print("just for reading")
```

### Problems with tests

A `challenge` block gives the reader starting code and checks their answer. Tests marked `hidden` only run on Submit.

```challenge
title: Two that add up
function: pair
--- python
def pair(numbers, target):
    # return the positions of the two numbers that add up to target
    return []
--- javascript
function pair(numbers, target) {
  // return the positions of the two numbers that add up to target
  return [];
}
--- tests
[[2, 7, 11, 15], 9] => [0, 1]
[[3, 2, 4], 6] => [1, 2]
hidden [[3, 3], 6] => [0, 1]
hidden [[-1, 4, 10, 5], 4] => [0, 3]
```

[^1]: Rest on the number to read one without losing your place.
