import { ChapterIllustration } from './geminiService';

interface FlipbookChapter {
  id: string;
  title: string;
  content: string;
}

interface FlipbookSpread {
  type: 'cover' | 'toc' | 'illustrated' | 'text_pair' | 'ending';
  chapterIndex?: number;
  chapterTitle?: string;
  leftHtml: string;
  rightHtml: string;
  spreadLabel?: string;
}

function escapeHtml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMarkdownParagraphsToHtml(rawText: string, isChapterStart: boolean): string {
  const cleaned = (rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/!\((?:placeholder|asset):[^)]*\)/gi, '')
    .replace(/\[(?:IMAGE|ILLUSTRATION(?:\s+CUE)?|ILLUSTRASJON|BILDE|VISUAL|FIGURE):[^\]]+\]/gi, '')
    .replace(/^\s*#{1,3}\s*Scene\s+\d+:[^\n]*\n+/i, '')
    .trim();

  if (!cleaned) return '';

  const blocks = cleaned.split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  let firstParaRendered = false;

  return blocks
    .map((block) => {
      if (/^#{1,4}\s+/.test(block)) {
        const heading = escapeHtml(block.replace(/^#{1,4}\s+/, '').trim());
        return `<h3 class="story-subheading">${heading}</h3>`;
      }
      let formatted = escapeHtml(block)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        .replace(/_(.+?)_/g, '<em>$1</em>')
        .replace(/\n/g, '<br/>');

      const dropCapClass = isChapterStart && !firstParaRendered ? ' story-p drop-cap' : ' story-p';
      firstParaRendered = true;
      return `<p class="${dropCapClass.trim()}">${formatted}</p>`;
    })
    .join('\n');
}

/**
 * Splits a chapter into logical illustrated spreads where each story text segment
 * pairs directly on the left page with its corresponding illustration on the right page.
 */
function buildBookSpreads(
  bookDetails: any,
  chapters: FlipbookChapter[],
  chapterIllustrations: ChapterIllustration[],
  imageBag: Record<string, string>,
  coverUrl?: string | null
): { spreads: FlipbookSpread[]; chapterStartSpread: Record<number, number>; isNorwegian: boolean } {
  const title = bookDetails?.title || 'Untitled Book';
  const subtitle = bookDetails?.subtitle || '';
  const author = bookDetails?.authorName || 'Author';
  const langLower = (bookDetails?.language || '').toLowerCase();
  const isNorwegian =
    langLower.startsWith('norwegian') ||
    langLower.includes('norsk') ||
    langLower.includes('bokmål') ||
    langLower.includes('nynorsk');
  const chapterWord = isNorwegian ? 'Kapittel' : 'Chapter';
  const year = new Date().getFullYear();

  const contentChapters = chapters.filter((ch) => {
    const t = (ch.title || '').toLowerCase().trim();
    return !t.includes('table of contents') && t !== 'contents' && t !== 'innhold';
  });

  const resolveImage = (rawUrl: string): string => {
    const u = (rawUrl || '').trim();
    if (u.startsWith('asset:')) {
      const aId = u.replace(/^asset:/i, '').trim();
      const matched = chapterIllustrations.find((i) => i.id === aId);
      return matched?.imageUrl || imageBag[aId] || '';
    }
    if (u.startsWith('data:image/') || u.startsWith('http://') || u.startsWith('https://')) {
      return u;
    }
    return '';
  };

  const spreads: FlipbookSpread[] = [];
  const chapterStartSpread: Record<number, number> = {};

  // SPREAD 0: Hardcover Front Cover (displayed as centered single cover or open cover spread)
  const coverImageHtml = coverUrl
    ? `<img src="${coverUrl}" alt="${escapeHtml(title)}" class="cover-art-img" />`
    : `<div class="cover-ornament">✦</div>
       <h1 class="cover-title">${escapeHtml(title)}</h1>
       ${subtitle ? `<p class="cover-subtitle">${escapeHtml(subtitle)}</p>` : ''}
       <div class="cover-divider"></div>
       <p class="cover-author">${escapeHtml(author)}</p>`;

  spreads.push({
    type: 'cover',
    spreadLabel: isNorwegian ? 'Forside' : 'Cover',
    leftHtml: `
      <div class="cover-inside-left">
        <div class="ex-libris">
          <div class="ex-libris-label">${isNorwegian ? 'DIGITAL BILDEBOK' : 'INTERACTIVE STORYBOOK'}</div>
          <div class="ex-libris-title">${escapeHtml(title)}</div>
          <div class="ex-libris-author">${isNorwegian ? 'av' : 'by'} ${escapeHtml(author)}</div>
          <p class="ex-libris-hint">${isNorwegian ? 'Bruk pilene ← → eller klikk på sidene for å bla.' : 'Use ← → arrow keys or click the page edges to flip.'}</p>
        </div>
      </div>
    `,
    rightHtml: `
      <div class="cover-front-card ${coverUrl ? 'has-cover-art' : ''}">
        ${coverImageHtml}
      </div>
    `
  });

  // Placeholder for TOC spread (we fill exact chapter spread links after building chapters)
  const tocSpreadIndex = spreads.length;
  spreads.push({
    type: 'toc',
    spreadLabel: isNorwegian ? 'Innhold' : 'Contents',
    leftHtml: '',
    rightHtml: ''
  });

  // BUILD CONTINUOUS STORY PAGE STREAM (Story starts cleanly on Spread 2 LEFT page; no wasted chapter filler pages!)
  interface StoryPage {
    html: string;
    chapterIndex: number;
    chapterTitle: string;
    label: string;
  }
  const storyPages: StoryPage[] = [];

  const renderInlineChapterHeader = (chIdx: number, cleanTitle: string) =>
    `<div class="chapter-header-compact">
       <span class="chapter-kicker-inline">${chapterWord} ${chIdx + 1}</span>
       <h2 class="chapter-title-compact">${escapeHtml(cleanTitle)}</h2>
     </div>`;

  const renderRunningHeader = (chIdx: number, cleanTitle: string) =>
    `<div class="running-header">${chapterWord} ${chIdx + 1} · ${escapeHtml(cleanTitle)}</div>`;

  const renderFullArtPage = (src: string, alt: string) => `
    <div class="page-mode-image-only">
      <div class="fullpage-art-frame">
        <img src="${src}" alt="${escapeHtml(alt)}" class="fullpage-art-img" />
      </div>
      ${alt ? `<p class="illustration-caption">${escapeHtml(alt)}</p>` : ''}
    </div>
  `;

  const renderMixedPage = (headerHtml: string, textHtml: string, src: string, alt: string, imgFirst: boolean) => {
    const artHtml = `
      <div class="mixed-art-zone">
        <div class="mixed-art-frame">
          <img src="${src}" alt="${escapeHtml(alt)}" class="mixed-art-img" />
        </div>
        ${alt ? `<p class="illustration-caption">${escapeHtml(alt)}</p>` : ''}
      </div>
    `;
    const proseHtml = `<div class="mixed-text-zone story-flow">${textHtml}</div>`;
    return `
      <div class="page-mode-mixed">
        ${headerHtml}
        ${imgFirst ? artHtml + proseHtml : proseHtml + artHtml}
      </div>
    `;
  };

  contentChapters.forEach((ch, chIdx) => {
    const cleanTitle = (ch.title || `${chapterWord} ${chIdx + 1}`).replace(/^Scene\s+\d+:\s*/i, '').trim();
    const startPageIndex = storyPages.length;
    // Spread 2 starts at storyPages[0] (left page = even index, right page = odd index)
    chapterStartSpread[chIdx] = 2 + Math.floor(startPageIndex / 2);

    const raw = (ch.content || '').replace(/\r\n/g, '\n');
    const pageBreakRegex = /(?:^|\n)\s*(?:\[NY\s+SIDE\]|\[PAGE\s*BREAK\]|<!--\s*pagebreak\s*-->)\s*(?:\n|$)/gi;

    // MODE A: Explicit author-defined page breaks ([NY SIDE] / [PAGEBREAK])
    if (pageBreakRegex.test(raw)) {
      const explicitPages = raw
        .split(pageBreakRegex)
        .map(p => p.trim())
        .filter(Boolean);

      explicitPages.forEach((pageContent, pIdx) => {
        const isFirstPage = pIdx === 0;
        const imgRegexLocal = /!\[([^\]]*)\]\(([^)]*)\)/g;
        const imgs: { src: string; alt: string }[] = [];
        const textOnly = pageContent.replace(imgRegexLocal, (_, alt, url) => {
          const resolved = resolveImage(url || '');
          if (resolved) imgs.push({ src: resolved, alt: (alt || '').trim() });
          return '';
        }).trim();

        const hasText = textOnly.length > 0;
        const hasImages = imgs.length > 0;

        if (hasImages && !hasText) {
          storyPages.push({
            html: renderFullArtPage(imgs[0].src, imgs[0].alt),
            chapterIndex: chIdx,
            chapterTitle: cleanTitle,
            label: `${chapterWord} ${chIdx + 1}`
          });
          return;
        }

        const headerBlock = isFirstPage ? renderInlineChapterHeader(chIdx, cleanTitle) : renderRunningHeader(chIdx, cleanTitle);

        if (hasImages && hasText) {
          const firstImgPos = pageContent.search(/!\[[^\]]*\]\([^)]*\)/);
          const firstTextPos = textOnly ? pageContent.indexOf(textOnly.slice(0, 12)) : -1;
          const imgFirst = firstImgPos !== -1 && (firstTextPos === -1 || firstImgPos < firstTextPos);
          storyPages.push({
            html: renderMixedPage(headerBlock, formatMarkdownParagraphsToHtml(textOnly, isFirstPage), imgs[0].src, imgs[0].alt, imgFirst),
            chapterIndex: chIdx,
            chapterTitle: cleanTitle,
            label: `${chapterWord} ${chIdx + 1}`
          });
          return;
        }

        storyPages.push({
          html: `<div class="page-mode-text-only">${headerBlock}<div class="story-flow">${formatMarkdownParagraphsToHtml(textOnly, isFirstPage)}</div></div>`,
          chapterIndex: chIdx,
          chapterTitle: cleanTitle,
          label: `${chapterWord} ${chIdx + 1}`
        });
      });
      return;
    }

    // MODE B: Smart compact pagination — combines short text+image on 1 lush page (keeping images big!),
    // or pairs longer text with a full-canvas seamless illustration on the facing page, with ZERO wasted blank pages!
    const imgRegex = /!\[([^\]]*)\]\(([^)]*)\)/g;
    interface Segment { text: string; imgSrc: string; imgAlt: string; }
    const segments: Segment[] = [];
    let lastIndex = 0;
    let m: RegExpExecArray | null;

    while ((m = imgRegex.exec(raw)) !== null) {
      const textBefore = raw.slice(lastIndex, m.index).trim();
      const alt = (m[1] || '').trim();
      const resolved = resolveImage(m[2] || '');
      if (resolved) {
        segments.push({ text: textBefore, imgSrc: resolved, imgAlt: alt });
      } else if (textBefore) {
        if (segments.length > 0 && !segments[segments.length - 1].imgSrc) {
          segments[segments.length - 1].text += '\n\n' + textBefore;
        } else {
          segments.push({ text: textBefore, imgSrc: '', imgAlt: '' });
        }
      }
      lastIndex = m.index + m[0].length;
    }

    const trailingText = raw.slice(lastIndex).trim();
    if (trailingText) segments.push({ text: trailingText, imgSrc: '', imgAlt: '' });
    if (segments.length === 0) segments.push({ text: raw, imgSrc: '', imgAlt: '' });

    const splitLongText = (txt: string, maxChars: number = 1350): string[] => {
      const paras = txt.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
      if (paras.length <= 1 || txt.length <= maxChars) return [txt];
      const chunks: string[] = [];
      let current = '';
      for (const p of paras) {
        if (current && (current.length + p.length + 2) > maxChars) {
          chunks.push(current);
          current = p;
        } else {
          current = current ? `${current}\n\n${p}` : p;
        }
      }
      if (current) chunks.push(current);
      return chunks;
    };

    let isFirstPageOfChapter = true;

    segments.forEach((seg) => {
      if (seg.imgSrc) {
        const textChunks = splitLongText(seg.text, 1350);
        // Any overflow chunks before the final chunk become clean text pages
        for (let i = 0; i < textChunks.length - 1; i++) {
          const hdr = isFirstPageOfChapter ? renderInlineChapterHeader(chIdx, cleanTitle) : renderRunningHeader(chIdx, cleanTitle);
          storyPages.push({
            html: `<div class="page-mode-text-only">${hdr}<div class="story-flow">${formatMarkdownParagraphsToHtml(textChunks[i], isFirstPageOfChapter)}</div></div>`,
            chapterIndex: chIdx,
            chapterTitle: cleanTitle,
            label: `${chapterWord} ${chIdx + 1}`
          });
          isFirstPageOfChapter = false;
        }

        const pairedText = (textChunks[textChunks.length - 1] || '').trim();
        const hdr = isFirstPageOfChapter ? renderInlineChapterHeader(chIdx, cleanTitle) : renderRunningHeader(chIdx, cleanTitle);

        // If the paired text is short (<= 480 chars), combine text + large blended illustration on ONE page to save pages without shrinking the image!
        if (pairedText && pairedText.length <= 480) {
          storyPages.push({
            html: renderMixedPage(hdr, formatMarkdownParagraphsToHtml(pairedText, isFirstPageOfChapter), seg.imgSrc, seg.imgAlt, false),
            chapterIndex: chIdx,
            chapterTitle: cleanTitle,
            label: `${chapterWord} ${chIdx + 1}`
          });
        } else {
          if (pairedText) {
            storyPages.push({
              html: `<div class="page-mode-text-only">${hdr}<div class="story-flow">${formatMarkdownParagraphsToHtml(pairedText, isFirstPageOfChapter)}</div></div>`,
              chapterIndex: chIdx,
              chapterTitle: cleanTitle,
              label: `${chapterWord} ${chIdx + 1}`
            });
          }
          storyPages.push({
            html: renderFullArtPage(seg.imgSrc, seg.imgAlt),
            chapterIndex: chIdx,
            chapterTitle: cleanTitle,
            label: `${chapterWord} ${chIdx + 1}`
          });
        }
        isFirstPageOfChapter = false;
      } else if (seg.text.trim()) {
        const textChunks = splitLongText(seg.text, 1350);
        textChunks.forEach((chunk) => {
          const hdr = isFirstPageOfChapter ? renderInlineChapterHeader(chIdx, cleanTitle) : renderRunningHeader(chIdx, cleanTitle);
          storyPages.push({
            html: `<div class="page-mode-text-only">${hdr}<div class="story-flow">${formatMarkdownParagraphsToHtml(chunk, isFirstPageOfChapter)}</div></div>`,
            chapterIndex: chIdx,
            chapterTitle: cleanTitle,
            label: `${chapterWord} ${chIdx + 1}`
          });
          isFirstPageOfChapter = false;
        });
      }
    });
  });

  // Pack continuous storyPages into 2-page spreads (Left = even index, Right = odd index)
  for (let i = 0; i < storyPages.length; i += 2) {
    const leftP = storyPages[i];
    const rightP = storyPages[i + 1];
    spreads.push({
      type: 'illustrated',
      chapterIndex: leftP.chapterIndex,
      chapterTitle: leftP.chapterTitle,
      spreadLabel: rightP && rightP.label !== leftP.label ? `${leftP.label} – ${rightP.label}` : leftP.label,
      leftHtml: leftP.html,
      rightHtml: rightP
        ? rightP.html
        : `<div class="ending-page">
             <div class="ending-symbol">✦</div>
             <h2 class="ending-title">${isNorwegian ? 'Snipp, snapp, snute!' : 'The End'}</h2>
             <p class="ending-sub">${isNorwegian ? `Takk for at du leste «${escapeHtml(title)}».` : `Thank you for reading "${escapeHtml(title)}".`}</p>
             <button type="button" class="restart-btn" onclick="goToSpread(0)">↺ ${isNorwegian ? 'Les boka på nytt' : 'Read Again'}</button>
           </div>`
    });
  }

  // Populate TOC spread now that we know exact spread index for every chapter
  const tocItemsHtml = contentChapters
    .map((ch, idx) => {
      const cleanTitle = (ch.title || `${chapterWord} ${idx + 1}`).replace(/^Scene\s+\d+:\s*/i, '').trim();
      const targetSpread = chapterStartSpread[idx] ?? 2;
      const displayPage = targetSpread * 2;
      return `
        <button type="button" class="toc-item" onclick="goToSpread(${targetSpread})">
          <span class="toc-num">${idx + 1}.</span>
          <span class="toc-label">${escapeHtml(cleanTitle)}</span>
          <span class="toc-dots"></span>
          <span class="toc-page">${displayPage}</span>
        </button>
      `;
    })
    .join('');

  spreads[tocSpreadIndex] = {
    type: 'toc',
    spreadLabel: isNorwegian ? 'Innhold' : 'Contents',
    leftHtml: `
      <div class="colophon-page">
        <div class="colophon-title">${escapeHtml(title)}</div>
        ${subtitle ? `<div class="colophon-subtitle">${escapeHtml(subtitle)}</div>` : ''}
        <div class="colophon-author">${escapeHtml(author)}</div>
        <div class="colophon-legal">
          <p>${isNorwegian ? `Opphavsrett © ${year} av ${escapeHtml(author)}` : `Copyright © ${year} by ${escapeHtml(author)}`}</p>
          <p>${isNorwegian ? 'Alle rettigheter forbeholdt.' : 'All rights reserved.'}</p>
          <p>${isNorwegian ? `Første digitale utgave, ${year}` : `First Digital Edition, ${year}`}</p>
        </div>
      </div>
    `,
    rightHtml: `
      <div class="toc-container">
        <h2 class="toc-heading">${isNorwegian ? 'Innhold' : 'Contents'}</h2>
        <div class="toc-list">${tocItemsHtml}</div>
      </div>
    `
  };

  // FINAL SPREAD: The End / About the Author
  spreads.push({
    type: 'ending',
    spreadLabel: isNorwegian ? 'Slutt' : 'The End',
    leftHtml: `
      <div class="ending-page">
        <div class="ending-symbol">✦</div>
        <h2 class="ending-title">${isNorwegian ? 'Snipp, snapp, snute!' : 'The End'}</h2>
        <p class="ending-sub">${isNorwegian ? `Takk for at du leste «${escapeHtml(title)}».` : `Thank you for reading "${escapeHtml(title)}".`}</p>
        <button type="button" class="restart-btn" onclick="goToSpread(0)">
          ↺ ${isNorwegian ? 'Les boka på nytt' : 'Read Again'}
        </button>
      </div>
    `,
    rightHtml: bookDetails?.aboutAuthor
      ? `<div class="about-author-box">
           <h3 class="toc-heading">${isNorwegian ? 'Om forfatteren' : 'About the Author'}</h3>
           <div class="story-flow">${formatMarkdownParagraphsToHtml(bookDetails.aboutAuthor, false)}</div>
         </div>`
      : `<div class="ending-page">
           <div class="colophon-title">${escapeHtml(title)}</div>
           <div class="colophon-author">${isNorwegian ? 'Skrevet av' : 'Written by'} ${escapeHtml(author)}</div>
         </div>`
  });

  return { spreads, chapterStartSpread, isNorwegian };
}

export function generateInteractiveFlipbookHtml(
  bookDetails: any,
  chapters: FlipbookChapter[],
  chapterIllustrations: ChapterIllustration[],
  imageBag: Record<string, string>,
  coverUrl?: string | null
): string {
  const title = bookDetails?.title || 'Untitled Book';
  const { spreads, chapterStartSpread, isNorwegian } = buildBookSpreads(
    bookDetails,
    chapters,
    chapterIllustrations,
    imageBag,
    coverUrl
  );

  const chapterWord = isNorwegian ? 'Kapittel' : 'Chapter';
  const contentChapters = chapters.filter((ch) => {
    const t = (ch.title || '').toLowerCase().trim();
    return !t.includes('table of contents') && t !== 'contents' && t !== 'innhold';
  });

  const chapterOptionsHtml = contentChapters
    .map((ch, idx) => {
      const cleanTitle = (ch.title || `${chapterWord} ${idx + 1}`).replace(/^Scene\s+\d+:\s*/i, '').trim();
      return `<option value="${chapterStartSpread[idx] ?? 2}">${idx + 1}. ${escapeHtml(cleanTitle)}</option>`;
    })
    .join('');

  const safeSpreadsJson = JSON.stringify(spreads).replace(/<\/script/gi, '<\\/script');

  return `<!DOCTYPE html>
<html lang="${isNorwegian ? 'nb' : 'en'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — ${isNorwegian ? 'Digital Bokfremviser' : 'Interactive Digital Book'}</title>
  <style>
    :root {
      --bg-app: #141824;
      --paper-bg: #fdfaf2;
      --paper-edge: #e9e0cc;
      --text-main: #231f1a;
      --text-muted: #766a59;
      --accent: #b45309;
      --spine-shadow: rgba(20, 14, 6, 0.22);
      --font-size: 16.5px;
    }
    body.theme-sepia {
      --bg-app: #231c15;
      --paper-bg: #f4ead4;
      --paper-edge: #dccab0;
      --text-main: #2d2216;
      --text-muted: #735c43;
      --accent: #9a3412;
    }
    body.theme-night {
      --bg-app: #090b10;
      --paper-bg: #181c26;
      --paper-edge: #272d3d;
      --text-main: #e7e5df;
      --text-muted: #98a0b3;
      --accent: #f59e0b;
      --spine-shadow: rgba(0, 0, 0, 0.55);
    }

    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      font-family: "Georgia", "Iowan Old Style", "Palatino Linotype", serif;
      background: radial-gradient(circle at 50% 25%, #232a3d 0%, var(--bg-app) 70%);
      color: var(--text-main);
      overflow: hidden;
      user-select: none;
    }

    .app-shell {
      display: flex;
      flex-direction: column;
      height: 100vh;
      width: 100vw;
    }

    /* Top Control Bar */
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 20px;
      background: rgba(10, 14, 24, 0.82);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      color: #f8fafc;
      font-family: system-ui, -apple-system, sans-serif;
      z-index: 30;
      flex-wrap: wrap;
    }
    .brand-group {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .brand-badge {
      background: linear-gradient(135deg, #f59e0b, #ea580c);
      color: #fff;
      font-size: 11px;
      font-weight: 800;
      padding: 4px 9px;
      border-radius: 8px;
      letter-spacing: 0.04em;
    }
    .brand-title {
      font-weight: 700;
      font-size: 14px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 280px;
    }
    .controls-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .ctrl-btn, .ctrl-select {
      background: rgba(255, 255, 255, 0.09);
      color: #f1f5f9;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 9px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s, transform 0.1s;
    }
    .ctrl-btn:hover, .ctrl-select:hover {
      background: rgba(255, 255, 255, 0.18);
    }
    .ctrl-select option {
      background: #1e293b;
      color: #fff;
    }

    /* Stage */
    .stage {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px 28px;
      position: relative;
      perspective: 2400px;
      min-height: 0;
    }

    .nav-arrow {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      width: 48px;
      height: 48px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(15, 23, 42, 0.72);
      color: #fff;
      font-size: 22px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      z-index: 25;
      transition: all 0.2s;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }
    .nav-arrow:hover:not(:disabled) {
      background: #f59e0b;
      border-color: #fbbf24;
      transform: translateY(-50%) scale(1.08);
    }
    .nav-arrow:disabled {
      opacity: 0.22;
      cursor: default;
    }
    .nav-prev { left: 16px; }
    .nav-next { right: 16px; }

    /* 3D Open Book Container */
    .book-wrapper {
      position: relative;
      width: min(1180px, 92vw);
      height: min(720px, 78vh);
      display: flex;
      border-radius: 14px;
      box-shadow:
        0 30px 70px rgba(0, 0, 0, 0.55),
        0 0 0 8px rgba(74, 52, 34, 0.55),
        0 0 0 10px rgba(255, 255, 255, 0.08);
      background: var(--paper-bg);
      transform-style: preserve-3d;
    }

    .page {
      flex: 1;
      width: 50%;
      height: 100%;
      background: var(--paper-bg);
      position: relative;
      overflow-y: auto;
      padding: 34px 40px 44px;
      scrollbar-width: thin;
    }
    .page-left {
      border-radius: 12px 0 0 12px;
      box-shadow: inset -22px 0 32px -18px var(--spine-shadow);
      border-right: 1px solid var(--paper-edge);
    }
    .page-right {
      border-radius: 0 12px 12px 0;
      box-shadow: inset 22px 0 32px -18px var(--spine-shadow);
    }

    .page-number {
      position: sticky;
      bottom: 0;
      padding-top: 10px;
      font-family: system-ui, sans-serif;
      font-size: 11px;
      font-weight: 600;
      color: var(--text-muted);
      text-align: center;
      opacity: 0.75;
    }

    /* 3D Turning Leaf Overlay */
    .flip-leaf {
      position: absolute;
      top: 0;
      width: 50%;
      height: 100%;
      background: var(--paper-bg);
      pointer-events: none;
      z-index: 20;
      display: none;
      backface-visibility: hidden;
      box-shadow: 0 12px 35px rgba(0, 0, 0, 0.35);
    }
    .flip-leaf.anim-next {
      display: block;
      right: 0;
      border-radius: 0 12px 12px 0;
      transform-origin: left center;
      animation: pageTurnNext 0.52s cubic-bezier(0.45, 0.05, 0.25, 1) forwards;
    }
    .flip-leaf.anim-prev {
      display: block;
      left: 0;
      border-radius: 12px 0 0 12px;
      transform-origin: right center;
      animation: pageTurnPrev 0.52s cubic-bezier(0.45, 0.05, 0.25, 1) forwards;
    }
    @keyframes pageTurnNext {
      0%   { transform: rotateY(0deg); filter: brightness(1); }
      50%  { transform: rotateY(-90deg); filter: brightness(0.86); }
      100% { transform: rotateY(-180deg); filter: brightness(0.95); }
    }
    @keyframes pageTurnPrev {
      0%   { transform: rotateY(0deg); filter: brightness(1); }
      50%  { transform: rotateY(90deg); filter: brightness(0.86); }
      100% { transform: rotateY(180deg); filter: brightness(0.95); }
    }

    /* Typography & Storybook Content */
    .running-header {
      font-family: system-ui, sans-serif;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--text-muted);
      margin-bottom: 18px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--paper-edge);
    }
    .chapter-header {
      margin-bottom: 20px;
      padding-bottom: 14px;
      border-bottom: 2px solid var(--paper-edge);
    }
    .chapter-kicker {
      font-family: system-ui, sans-serif;
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.16em;
      color: var(--accent);
      margin-bottom: 6px;
    }
    .chapter-title {
      margin: 0;
      font-size: 25px;
      line-height: 1.22;
      color: var(--text-main);
    }
    .story-flow {
      font-size: var(--font-size);
      line-height: 1.72;
      user-select: text;
    }
    .story-p {
      margin: 0 0 0.95em 0;
      text-align: left;
    }
    .story-p.drop-cap::first-letter {
      float: left;
      font-size: 3.1em;
      line-height: 0.85;
      padding-right: 8px;
      padding-top: 4px;
      font-weight: 700;
      color: var(--accent);
    }
    .story-subheading {
      font-size: 1.15em;
      margin: 1.1em 0 0.5em;
      color: var(--accent);
    }

    /* Illustration Page */
    .illustration-page {
      height: calc(100% - 28px);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
    }
    .illustration-frame {
      width: 100%;
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(120, 90, 50, 0.06);
      border: 1px solid var(--paper-edge);
      border-radius: 14px;
      padding: 12px;
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.08);
    }
    .story-illustration {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      border-radius: 10px;
      display: block;
    }
    .illustration-caption {
      margin: 0;
      font-size: 13px;
      font-style: italic;
      color: var(--text-muted);
      text-align: center;
      padding: 0 8px;
    }

    /* Compact Inline Chapter Header (no wasted half-page gaps!) */
    .chapter-header-compact {
      margin-bottom: 14px;
      padding-bottom: 8px;
      border-bottom: 1.5px solid var(--paper-edge);
      display: flex;
      align-items: baseline;
      gap: 10px;
      flex-wrap: wrap;
    }
    .chapter-kicker-inline {
      font-family: system-ui, sans-serif;
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.14em;
      color: var(--accent);
      flex-shrink: 0;
    }
    .chapter-title-compact {
      margin: 0;
      font-size: 20px;
      line-height: 1.2;
      color: var(--text-main);
    }

    /* Seamless Paper-Blended Illustrations (Transparent Watercolor Integration — NO clunky boxes!) */
    .page-mode-image-only {
      height: calc(100% - 22px);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .fullpage-art-frame {
      width: 100%;
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      border: none;
      padding: 0;
    }
    .fullpage-art-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: 10px;
      display: block;
      mix-blend-mode: multiply;
      -webkit-mask-image: radial-gradient(ellipse 96% 96% at 50% 50%, #000 84%, transparent 100%);
      mask-image: radial-gradient(ellipse 96% 96% at 50% 50%, #000 84%, transparent 100%);
    }
    .page-mode-mixed {
      height: calc(100% - 22px);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .mixed-text-zone {
      flex: 0 0 auto;
    }
    .mixed-art-zone {
      flex: 1 1 0;
      min-height: 46%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .mixed-art-frame {
      width: 100%;
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      border: none;
      padding: 0;
    }
    .mixed-art-img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: 100%;
      object-fit: contain;
      border-radius: 10px;
      display: block;
      mix-blend-mode: multiply;
      -webkit-mask-image: radial-gradient(ellipse 94% 94% at 50% 50%, #000 82%, transparent 100%);
      mask-image: radial-gradient(ellipse 94% 94% at 50% 50%, #000 82%, transparent 100%);
    }
    body.theme-night .fullpage-art-img,
    body.theme-night .mixed-art-img {
      mix-blend-mode: normal;
      -webkit-mask-image: none;
      mask-image: none;
    }

    /* Cover, TOC & Ending Pages */
    .cover-inside-left, .colophon-page, .ending-page {
      height: calc(100% - 24px);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 20px;
    }
    .ex-libris {
      border: 2px double var(--paper-edge);
      border-radius: 16px;
      padding: 30px 26px;
      max-width: 340px;
    }
    .ex-libris-label {
      font-family: system-ui, sans-serif;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.18em;
      color: var(--accent);
      margin-bottom: 12px;
    }
    .ex-libris-title {
      font-size: 22px;
      font-weight: 700;
      margin-bottom: 6px;
    }
    .ex-libris-author {
      font-size: 14px;
      color: var(--text-muted);
      margin-bottom: 18px;
    }
    .ex-libris-hint {
      font-family: system-ui, sans-serif;
      font-size: 12px;
      color: var(--text-muted);
      margin: 0;
    }
    .cover-front-card {
      height: calc(100% - 10px);
      border-radius: 12px;
      background: linear-gradient(145deg, #1e293b 0%, #312e81 55%, #7c2d12 100%);
      color: #fef3c7;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 36px;
      border: 3px solid rgba(251, 191, 36, 0.45);
      box-shadow: inset 0 0 40px rgba(0, 0, 0, 0.35);
    }
    .cover-front-card.has-cover-art {
      padding: 0;
      background: #0f172a;
      overflow: hidden;
    }
    .cover-art-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .cover-ornament { font-size: 32px; color: #fbbf24; margin-bottom: 16px; }
    .cover-title { font-size: 34px; line-height: 1.18; margin: 0 0 12px; color: #fffbeb; }
    .cover-subtitle { font-size: 15px; opacity: 0.85; margin: 0 0 22px; font-style: italic; }
    .cover-divider { width: 70px; height: 2px; background: #fbbf24; margin: 14px 0 20px; }
    .cover-author { font-family: system-ui, sans-serif; font-size: 14px; letter-spacing: 0.16em; text-transform: uppercase; font-weight: 700; color: #fde68a; }

    .colophon-title { font-size: 24px; font-weight: 700; margin-bottom: 8px; }
    .colophon-subtitle { font-size: 14px; font-style: italic; color: var(--text-muted); margin-bottom: 12px; }
    .colophon-author { font-size: 15px; font-weight: 600; color: var(--accent); margin-bottom: 28px; }
    .colophon-legal { font-size: 12px; color: var(--text-muted); line-height: 1.6; max-width: 320px; }

    .toc-heading { font-size: 22px; margin: 0 0 18px; color: var(--text-main); border-bottom: 2px solid var(--paper-edge); padding-bottom: 10px; }
    .toc-list { display: flex; flex-direction: column; gap: 6px; }
    .toc-item {
      display: flex;
      align-items: baseline;
      gap: 8px;
      background: transparent;
      border: none;
      padding: 7px 10px;
      border-radius: 8px;
      color: var(--text-main);
      font-family: inherit;
      font-size: 14px;
      text-align: left;
      cursor: pointer;
      transition: background 0.15s;
    }
    .toc-item:hover { background: rgba(180, 83, 9, 0.1); }
    .toc-num { font-weight: 700; color: var(--accent); min-width: 24px; }
    .toc-dots { flex: 1; border-bottom: 1px dotted var(--text-muted); opacity: 0.4; }
    .toc-page { font-family: system-ui, sans-serif; font-size: 12px; font-weight: 700; color: var(--text-muted); }

    .chapter-end-ornament {
      height: calc(100% - 60px);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      color: var(--text-muted);
      gap: 10px;
    }
    .ornament-symbol { font-size: 20px; letter-spacing: 0.4em; color: var(--accent); }
    .ornament-note { font-size: 13px; font-style: italic; margin: 0; }
    .ending-symbol { font-size: 36px; color: var(--accent); margin-bottom: 12px; }
    .ending-title { font-size: 28px; margin: 0 0 10px; }
    .ending-sub { font-size: 15px; color: var(--text-muted); margin: 0 0 24px; }
    .restart-btn {
      background: linear-gradient(135deg, #f59e0b, #ea580c);
      color: #fff;
      border: none;
      padding: 10px 22px;
      border-radius: 10px;
      font-family: system-ui, sans-serif;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 6px 18px rgba(234, 88, 12, 0.35);
    }

    /* Bottom Progress Footer */
    .bottombar {
      padding: 10px 24px 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 16px;
      color: #cbd5e1;
      font-family: system-ui, sans-serif;
      font-size: 12px;
      font-weight: 600;
    }
    .progress-track {
      width: min(360px, 45vw);
      height: 6px;
      background: rgba(255, 255, 255, 0.12);
      border-radius: 999px;
      overflow: hidden;
      cursor: pointer;
    }
    .progress-fill {
      height: 100%;
      background: linear-gradient(90deg, #f59e0b, #fbbf24);
      border-radius: 999px;
      transition: width 0.3s ease;
    }

    /* Responsive mobile/narrow stack */
    @media (max-width: 820px) {
      .stage { padding: 10px; }
      .book-wrapper {
        flex-direction: column;
        width: 96vw;
        height: 80vh;
      }
      .page {
        width: 100%;
        height: 50%;
        padding: 18px 20px;
      }
      .page-left { border-radius: 12px 12px 0 0; border-right: none; border-bottom: 1px solid var(--paper-edge); box-shadow: none; }
      .page-right { border-radius: 0 0 12px 12px; box-shadow: none; }
      .nav-arrow { width: 38px; height: 38px; font-size: 18px; }
      .nav-prev { left: 6px; }
      .nav-next { right: 6px; }
    }
  </style>
</head>
<body>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand-group">
        <span class="brand-badge">📖 BOKFREMVISER</span>
        <span class="brand-title">${escapeHtml(title)}</span>
      </div>

      <div class="controls-group">
        <select id="chapterJump" class="ctrl-select" onchange="goToSpread(Number(this.value))" title="${isNorwegian ? 'Hopp til kapittel' : 'Jump to chapter'}">
          <option value="0">📖 ${isNorwegian ? 'Forside' : 'Cover'}</option>
          <option value="1">📑 ${isNorwegian ? 'Innhold' : 'Contents'}</option>
          ${chapterOptionsHtml}
        </select>

        <button type="button" class="ctrl-btn" onclick="adjustFont(-1.5)" title="${isNorwegian ? 'Mindre tekst' : 'Smaller text'}">A−</button>
        <button type="button" class="ctrl-btn" onclick="adjustFont(1.5)" title="${isNorwegian ? 'Større tekst' : 'Larger text'}">A+</button>

        <button type="button" class="ctrl-btn" onclick="setTheme('day')" title="${isNorwegian ? 'Dagmodus' : 'Day'}">☀️</button>
        <button type="button" class="ctrl-btn" onclick="setTheme('sepia')" title="${isNorwegian ? 'Varmt papir' : 'Sepia'}">🕯️</button>
        <button type="button" class="ctrl-btn" onclick="setTheme('night')" title="${isNorwegian ? 'Nattmodus' : 'Night'}">🌙</button>

        <button type="button" class="ctrl-btn" onclick="toggleFullscreen()" title="${isNorwegian ? 'Fullskjerm' : 'Fullscreen'}">⛶</button>
      </div>
    </header>

    <main class="stage" id="stage">
      <button type="button" class="nav-arrow nav-prev" id="btnPrev" onclick="flipPrev()" title="${isNorwegian ? 'Forrige side (←)' : 'Previous page (←)'}">‹</button>

      <div class="book-wrapper" id="bookWrapper">
        <div class="page page-left" id="pageLeft"></div>
        <div class="page page-right" id="pageRight"></div>
        <div class="flip-leaf" id="flipLeaf"></div>
      </div>

      <button type="button" class="nav-arrow nav-next" id="btnNext" onclick="flipNext()" title="${isNorwegian ? 'Neste side (→)' : 'Next page (→)'}">›</button>
    </main>

    <footer class="bottombar">
      <span id="pageIndicator"></span>
      <div class="progress-track" id="progressTrack">
        <div class="progress-fill" id="progressFill"></div>
      </div>
      <span id="spreadLabel"></span>
    </footer>
  </div>

  <script>
    const SPREADS = ${safeSpreadsJson};
    const IS_NO = ${isNorwegian ? 'true' : 'false'};
    let currentIdx = 0;
    let isFlipping = false;
    let fontSizePx = 16.5;

    const pageLeft = document.getElementById('pageLeft');
    const pageRight = document.getElementById('pageRight');
    const flipLeaf = document.getElementById('flipLeaf');
    const btnPrev = document.getElementById('btnPrev');
    const btnNext = document.getElementById('btnNext');
    const pageIndicator = document.getElementById('pageIndicator');
    const progressFill = document.getElementById('progressFill');
    const spreadLabel = document.getElementById('spreadLabel');
    const chapterJump = document.getElementById('chapterJump');

    function renderSpread(idx) {
      const s = SPREADS[idx];
      if (!s) return;
      const leftNum = idx === 0 ? '' : (idx * 2);
      const rightNum = idx === 0 ? '' : (idx * 2 + 1);

      pageLeft.innerHTML = s.leftHtml + (leftNum ? '<div class="page-number">' + leftNum + '</div>' : '');
      pageRight.innerHTML = s.rightHtml + (rightNum ? '<div class="page-number">' + rightNum + '</div>' : '');
      pageLeft.scrollTop = 0;
      pageRight.scrollTop = 0;

      btnPrev.disabled = idx <= 0;
      btnNext.disabled = idx >= SPREADS.length - 1;

      const totalPages = (SPREADS.length - 1) * 2 + 1;
      pageIndicator.textContent = idx === 0
        ? (IS_NO ? 'Forside' : 'Cover')
        : (IS_NO ? 'Side ' + leftNum + '–' + rightNum + ' av ' + totalPages : 'Pages ' + leftNum + '–' + rightNum + ' of ' + totalPages);

      spreadLabel.textContent = s.spreadLabel || '';
      const pct = Math.round((idx / Math.max(1, SPREADS.length - 1)) * 100);
      progressFill.style.width = pct + '%';

      // Sync dropdown if exact match
      if (chapterJump) {
        const opt = Array.from(chapterJump.options).find(o => Number(o.value) === idx);
        if (opt) chapterJump.value = String(idx);
      }
    }

    function animateAndGo(targetIdx, direction) {
      if (isFlipping || targetIdx < 0 || targetIdx >= SPREADS.length || targetIdx === currentIdx) return;
      isFlipping = true;
      flipLeaf.className = 'flip-leaf ' + (direction === 'next' ? 'anim-next' : 'anim-prev');
      setTimeout(function() {
        currentIdx = targetIdx;
        renderSpread(currentIdx);
      }, 240);
      setTimeout(function() {
        flipLeaf.className = 'flip-leaf';
        isFlipping = false;
      }, 530);
    }

    function flipNext() { animateAndGo(currentIdx + 1, 'next'); }
    function flipPrev() { animateAndGo(currentIdx - 1, 'prev'); }
    function goToSpread(idx) {
      if (idx === currentIdx) return;
      animateAndGo(idx, idx > currentIdx ? 'next' : 'prev');
    }

    function adjustFont(delta) {
      fontSizePx = Math.max(13, Math.min(24, fontSizePx + delta));
      document.documentElement.style.setProperty('--font-size', fontSizePx + 'px');
    }

    function setTheme(mode) {
      document.body.classList.remove('theme-sepia', 'theme-night');
      if (mode === 'sepia') document.body.classList.add('theme-sepia');
      if (mode === 'night') document.body.classList.add('theme-night');
    }

    function toggleFullscreen() {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.();
      } else {
        document.exitFullscreen?.();
      }
    }

    // Keyboard arrows
    document.addEventListener('keydown', function(e) {
      if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); flipNext(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); flipPrev(); }
    });

    // Touch swipe support
    let touchStartX = 0;
    const stage = document.getElementById('stage');
    stage.addEventListener('touchstart', function(e) { touchStartX = e.changedTouches[0].screenX; }, { passive: true });
    stage.addEventListener('touchend', function(e) {
      const diff = e.changedTouches[0].screenX - touchStartX;
      if (diff < -50) flipNext();
      if (diff > 50) flipPrev();
    }, { passive: true });

    // Click progress bar to scrub through book
    document.getElementById('progressTrack').addEventListener('click', function(e) {
      const rect = this.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const target = Math.round(ratio * (SPREADS.length - 1));
      goToSpread(target);
    });

    renderSpread(0);
  </script>
</body>
</html>`;
}

export function openInteractiveFlipbook(
  bookDetails: any,
  chapters: FlipbookChapter[],
  chapterIllustrations: ChapterIllustration[],
  imageBag: Record<string, string>,
  coverUrl?: string | null
) {
  const html = generateInteractiveFlipbookHtml(bookDetails, chapters, chapterIllustrations, imageBag, coverUrl);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const win = window.open(blobUrl, '_blank');
  if (!win) {
    alert('Vennligst tillat popup-vinduer i nettleseren for å åpne den digitale bokfremviseren.');
  }
}

export function downloadInteractiveFlipbookHtml(
  bookDetails: any,
  chapters: FlipbookChapter[],
  chapterIllustrations: ChapterIllustration[],
  imageBag: Record<string, string>,
  coverUrl?: string | null
) {
  const html = generateInteractiveFlipbookHtml(bookDetails, chapters, chapterIllustrations, imageBag, coverUrl);
  const safeTitle = (bookDetails?.title || 'Digital_Book')
    .replace(/[^a-zA-Z0-9æøåÆØÅ _-]/g, '')
    .trim()
    .replace(/\s+/g, '_') || 'Digital_Book';
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeTitle}_Digital_Bokfremviser.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
