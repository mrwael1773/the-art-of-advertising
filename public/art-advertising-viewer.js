(() => {
  "use strict";
  const config = window.ART_AD_CONFIG || {};
  const pdfUrl = config.pdfDownloadUrl;
  const pageNodes = [1, 2].map(number => ({
    number,
    root: document.getElementById("pdf-page-" + number),
    canvas: document.querySelector("#pdf-page-" + number + " canvas"),
    image: document.querySelector("#pdf-page-" + number + " .page-image"),
    layer: document.querySelector("#pdf-page-" + number + " .textLayer"),
    highlightLayer: document.querySelector("#pdf-page-" + number + " .sentence-highlight-layer"),
    answerHighlightLayer: document.querySelector("#pdf-page-" + number + " .answer-highlight-layer"),
    activeWordMark: null,
    model: null
  }));
  pageNodes.forEach(info => {
    info.image?.addEventListener("error", () => {
      info.image.hidden = true;
      if (info.canvas) info.canvas.style.opacity = "1";
    });
  });
  const status = document.getElementById("speech-status");
  const speed = document.getElementById("speech-speed");
  const speedValue = document.getElementById("speed-value");
  const playButton = document.getElementById("play-reading");
  const pauseButton = document.getElementById("pause-reading");
  const resumeButton = document.getElementById("resume-reading");
  const stopButton = document.getElementById("stop-reading");
  const selectedWordPanel = document.getElementById("selected-word-panel");
  const selectedWordText = document.getElementById("selected-word-text");
  const listenSelectedWord = document.getElementById("listen-selected-word");
  const translateSelectedWord = document.getElementById("translate-selected-word");
  const selectedWordTranslation = document.getElementById("selected-word-translation");
  const backToReading = document.getElementById("back-to-reading");
  let selectedWordState = null;
  const sentences = Array.isArray(config.passageSentences) ? config.passageSentences : [];
  const supported = "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance === "function";
  const synth = supported ? window.speechSynthesis : null;
  let currentIndex = -1;
  let currentWordIndex = 0;
  let queueToken = 0;
  // Speech engines can deliver a delayed boundary event from the previous
  // utterance after onend has already started the next sentence. Track the
  // exact utterance object so stale events can never move the new highlight.
  let activeUtterance = null;
  let pdfDocument = null;
  let resizeHandle = 0;
  let lastWidth = 0;

  const setStatus = message => { if (status) status.textContent = message; };
  const setButtons = enabled => {
    [playButton, pauseButton, resumeButton, stopButton].forEach(button => {
      if (button) button.disabled = !enabled;
    });
  };
  const normalizeToken = value => String(value || "")
    .replace(/ﬁ/g, "fi").replace(/ﬂ/g, "fl").replace(/[’‘]/g, "'").toLowerCase();
  const tokenPattern = /[a-z0-9ﬁﬂ]+(?:['’][a-zﬁﬂ]+)?/gi;
  const sentenceTokens = value => (String(value || "").match(tokenPattern) || []).map(normalizeToken);

  function makeItemTokens(items, textDivs) {
    const tokens = [];
    items.forEach((item, itemIndex) => {
      // Offsets must be measured against the exact text PDF.js rendered into
      // the selectable text layer, not the source item's pre-render string.
      const value = String(textDivs[itemIndex]?.textContent ?? item.str ?? "");
      for (const match of value.matchAll(tokenPattern)) {
        tokens.push({
          token: normalizeToken(match[0]),
          itemIndex,
          start: match.index,
          end: match.index + match[0].length
        });
      }
    });
    return tokens;
  }

  function locateSentenceTokens(sentence, tokens) {
    const wanted = sentenceTokens(sentence.text);
    if (!wanted.length) return [];
    const matches = [];
    for (let start = 0; start <= tokens.length - wanted.length; start++) {
      let matched = true;
      for (let offset = 0; offset < wanted.length; offset++) {
        if (tokens[start + offset].token !== wanted[offset]) {
          matched = false;
          break;
        }
      }
      if (matched) matches.push(tokens.slice(start, start + wanted.length));
    }
    // Never guess when the same sentence occurs more than once on a page.
    // A guessed first match can send the student to the wrong passage location.
    return matches.length === 1 ? matches[0] : [];
  }

  async function renderPage(pageInfo) {
    const page = await pdfDocument.getPage(pageInfo.number);
    const width = Math.max(260, (pageInfo.root.parentElement?.clientWidth || 900) - 28);
    const base = page.getViewport({ scale: 1 });
    const scale = width / base.width;
    const viewport = page.getViewport({ scale });
    const outputScale = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = pageInfo.canvas;
    const context = canvas.getContext("2d", { alpha: false });
    canvas.width = Math.ceil(viewport.width * outputScale);
    canvas.height = Math.ceil(viewport.height * outputScale);
    canvas.style.width = viewport.width + "px";
    canvas.style.height = viewport.height + "px";
    pageInfo.root.style.width = viewport.width + "px";
    pageInfo.root.style.height = viewport.height + "px";
    pageInfo.layer.style.width = viewport.width + "px";
    pageInfo.layer.style.height = viewport.height + "px";
    // PDF.js 3.11 reads this CSS variable while laying out text spans.
    // Keep it identical to the viewport scale for accurate source geometry.
    pageInfo.layer.style.setProperty("--scale-factor", String(viewport.scale));
    pageInfo.highlightLayer.style.width = viewport.width + "px";
    pageInfo.highlightLayer.style.height = viewport.height + "px";
    pageInfo.answerHighlightLayer.style.width = viewport.width + "px";
    pageInfo.answerHighlightLayer.style.height = viewport.height + "px";
    pageInfo.layer.replaceChildren();
    pageInfo.highlightLayer.replaceChildren();
    pageInfo.answerHighlightLayer.replaceChildren();

    await page.render({
      canvasContext: context,
      viewport,
      transform: outputScale === 1 ? null : [outputScale, 0, 0, outputScale, 0, 0]
    }).promise;

    const textContent = await page.getTextContent();
    const textDivs = [];
    const textLayerTask = window.pdfjsLib.renderTextLayer({
      textContent,
      container: pageInfo.layer,
      viewport,
      textDivs
    });
    await textLayerTask.promise;
    textDivs.forEach((div, index) => { div.dataset.pdfItemIndex = String(index); });
    pageInfo.model = {
      page,
      viewport,
      items: textContent.items,
      textDivs,
      tokens: makeItemTokens(textContent.items, textDivs),
      sentenceMatches: new Map()
    };
    sentences.forEach((sentence, index) => {
      if (Number(sentence.page) !== pageInfo.number) return;
      const match = locateSentenceTokens(sentence, pageInfo.model.tokens);
      if (match.length) pageInfo.model.sentenceMatches.set(index, match);
    });
    buildWordHitLayer(pageInfo);
  }

  // Build fixed SVG hit areas from the measured word rectangles. This mirrors
  // World of Plastic: each word has its own stable hit target, so touch input
  // never depends on Safari caret offsets or overlapping PDF text spans.
  function buildWordHitLayer(pageInfo) {
    if (!pageInfo.model) return;
    const svgNS = "http://www.w3.org/2000/svg";
    let svg = pageInfo.hitLayer;
    if (!svg) {
      svg = document.createElementNS(svgNS, "svg");
      svg.classList.add("word-hit-layer");
      svg.setAttribute("role", "group");
      svg.setAttribute("aria-label", "مناطق الضغط على كلمات القطعة");
      svg.addEventListener("click", event => {
        const target = event.target.closest(".word-hit");
        if (!target) return;
        const sentenceIndex = Number(target.dataset.sentenceIndex);
        const wordIndex = Number(target.dataset.wordIndex);
        if (!Number.isInteger(sentenceIndex) || !Number.isInteger(wordIndex)) return;
        if (selectedWordState?.sentenceIndex !== sentenceIndex) {
          showSelectedSentence(pageInfo, sentenceIndex);
          return;
        }
        showSelectedWord(pageInfo, sentenceIndex, wordIndex);
        highlightSpokenWord(sentenceIndex, wordIndex);
      });
      svg.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        const target = event.target.closest(".word-hit");
        if (!target) return;
        event.preventDefault();
        const sentenceIndex = Number(target.dataset.sentenceIndex);
        const wordIndex = Number(target.dataset.wordIndex);
        if (!Number.isInteger(sentenceIndex) || !Number.isInteger(wordIndex)) return;
        if (selectedWordState?.sentenceIndex !== sentenceIndex) {
          showSelectedSentence(pageInfo, sentenceIndex);
          return;
        }
        showSelectedWord(pageInfo, sentenceIndex, wordIndex);
        highlightSpokenWord(sentenceIndex, wordIndex);
      });
      pageInfo.root.appendChild(svg);
      pageInfo.hitLayer = svg;
    }

    const viewport = pageInfo.model.viewport;
    const pageRect = pageInfo.root.getBoundingClientRect();
    if (!pageRect.width || !pageRect.height) return;
    svg.setAttribute("viewBox", `0 0 ${viewport.width} ${viewport.height}`);
    svg.replaceChildren();

    for (const [sentenceIndex, tokens] of pageInfo.model.sentenceMatches) {
      tokens.forEach((token, wordIndex) => {
        const textNode = pageInfo.model.textDivs[token.itemIndex]?.firstChild;
        if (!textNode || textNode.nodeType !== Node.TEXT_NODE ||
            token.start < 0 || token.end > textNode.length || token.end <= token.start) return;
        const range = document.createRange();
        try {
          range.setStart(textNode, token.start);
          range.setEnd(textNode, token.end);
        } catch { return; }

        const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
        rects.forEach((rect, fragmentIndex) => {
          const scaleX = viewport.width / pageRect.width;
          const scaleY = viewport.height / pageRect.height;
          const measuredLeft = (rect.left - pageRect.left) * scaleX;
          const measuredTop = (rect.top - pageRect.top) * scaleY;
          const measuredWidth = rect.width * scaleX;
          const measuredHeight = rect.height * scaleY;
          const hitWidth = Math.max(8, measuredWidth);
          const hitHeight = Math.max(12, measuredHeight);
          const x = Math.max(0, measuredLeft - (hitWidth - measuredWidth) / 2);
          const y = Math.max(0, measuredTop - (hitHeight - measuredHeight) / 2);
          const hit = document.createElementNS(svgNS, "rect");
          hit.setAttribute("class", "word-hit");
          hit.setAttribute("x", String(x));
          hit.setAttribute("y", String(y));
          hit.setAttribute("width", String(Math.min(viewport.width - x, hitWidth)));
          hit.setAttribute("height", String(Math.min(viewport.height - y, hitHeight)));
          hit.dataset.sentenceIndex = String(sentenceIndex);
          hit.dataset.wordIndex = String(wordIndex);
          hit.setAttribute("role", "button");
          hit.setAttribute("aria-label", "تحديد كلمة " + range.toString());
          hit.setAttribute("aria-pressed", "false");
          hit.setAttribute("tabindex", fragmentIndex === 0 ? "0" : "-1");
          svg.appendChild(hit);
        });
      });
    }
  }

  function clearHighlight() {
    pageNodes.forEach(info => {
      info.activeWordMark?.remove();
      info.activeWordMark = null;
      info.highlightLayer?.replaceChildren();
    });
  }

  function addWordHighlight(pageInfo, token) {
    const span = pageInfo.model.textDivs[token.itemIndex];
    const textNode = span?.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE ||
        token.start < 0 || token.end > textNode.length || token.end <= token.start) return false;

    const range = document.createRange();
    try {
      range.setStart(textNode, token.start);
      range.setEnd(textNode, token.end);
      const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
      if (!rects.length) return false;

      // Use the selected word's own DOM Range geometry. Scanning the hidden
      // PDF canvas for dark pixels can mistake ink from the next printed line
      // for the selected word when PDF.js gives the span a tall line box.
      // The Range already identifies the exact characters and their line;
      // tighten only its vertical box while preserving its measured width.
      const pageRect = pageInfo.root.getBoundingClientRect();
      const pageScaleX = pageRect.width / Math.max(1, pageInfo.root.offsetWidth);
      const pageScaleY = pageRect.height / Math.max(1, pageInfo.root.offsetHeight);
      if (!Number.isFinite(pageScaleX) || !Number.isFinite(pageScaleY) ||
          pageScaleX <= 0 || pageScaleY <= 0) return false;

      const group = document.createElement("span");
      group.className = "active-spoken-word";
      group.dataset.word = range.toString();
      group.dataset.itemIndex = String(token.itemIndex);
      group.dataset.start = String(token.start);
      group.dataset.end = String(token.end);

      rects.forEach(rect => {
        // A single word Range belongs to one text line. Center a compact mark
        // inside that exact line box so it cannot drift onto the next sentence.
        const markHeight = Math.min(rect.height, rect.height * 0.72);
        const top = rect.top + (rect.height - markHeight) / 2;
        const left = (rect.left - pageRect.left) / pageScaleX;
        const localTop = (top - pageRect.top) / pageScaleY;
        const width = rect.width / pageScaleX;
        const height = markHeight / pageScaleY;
        if (![left, localTop, width, height].every(Number.isFinite) ||
            width <= 0 || height <= 0) return;

        const fragment = document.createElement("span");
        fragment.className = "spoken-word-fragment";
        fragment.style.left = left + "px";
        fragment.style.top = localTop + "px";
        fragment.style.width = width + "px";
        fragment.style.height = height + "px";
        group.appendChild(fragment);
      });

      if (!group.childElementCount) return false;
      pageInfo.highlightLayer.appendChild(group);
      pageInfo.activeWordMark = group;
      return true;
    } catch {
      return false;
    }
  }

  function showEvidenceSentence(id) {
    const index = sentences.findIndex(sentence => String(sentence.id) === String(id));
    if (index < 0) return false;
    const sentence = sentences[index];
    const pageInfo = pageNodes.find(info => info.number === Number(sentence.page));
    const tokens = pageInfo?.model?.sentenceMatches.get(index);
    if (!pageInfo || !tokens?.length || !pageInfo.answerHighlightLayer) {
      setStatus("تعذر تحديد الجملة المطلوبة في صفحة الكتاب الأصلية.");
      return false;
    }
    queueToken++;
    activeUtterance = null;
    synth?.cancel();
    clearHighlight();
    pageNodes.forEach(info => info.answerHighlightLayer?.replaceChildren());
    const pageRect = pageInfo.root.getBoundingClientRect();
    const pageScaleX = pageRect.width / Math.max(1, pageInfo.root.offsetWidth);
    const pageScaleY = pageRect.height / Math.max(1, pageInfo.root.offsetHeight);
    const group = document.createElement("span");
    group.className = "answer-sentence-highlight";
    group.dataset.sentenceId = sentence.id;
    const lineRects = [];
    for (const token of tokens) {
      const node = pageInfo.model.textDivs[token.itemIndex]?.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) return false;
      const wordRange = document.createRange();
      try {
        wordRange.setStart(node, token.start);
        wordRange.setEnd(node, token.end);
      } catch { return false; }
      for (const rect of Array.from(wordRange.getClientRects())) {
        if (rect.width > 0 && rect.height > 0) lineRects.push(rect);
      }
    }
    if (!lineRects.length) return false;
    // Merge only the matched sentence's word boxes on each printed line.
    // A whole-sentence DOM Range can produce oversized line boxes on PDFs with
    // multiple columns; per-word geometry avoids highlighting unrelated text.
    const lines = [];
    lineRects.sort((a, b) => a.top - b.top || a.left - b.left);
    for (const rect of lineRects) {
      let line = lines.find(item => Math.abs(item.top - rect.top) <= Math.max(3, rect.height * 0.3));
      if (!line) {
        line = { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
        lines.push(line);
      } else {
        line.top = Math.min(line.top, rect.top);
        line.bottom = Math.max(line.bottom, rect.bottom);
        line.left = Math.min(line.left, rect.left);
        line.right = Math.max(line.right, rect.right);
      }
    }
    group.dataset.highlightedText = sentence.text;
    lines.forEach(line => {
      const fragment = document.createElement("span");
      fragment.className = "answer-sentence-fragment";
      fragment.style.left = ((line.left - pageRect.left) / pageScaleX - 1) + "px";
      fragment.style.top = ((line.top - pageRect.top) / pageScaleY - 1) + "px";
      fragment.style.width = ((line.right - line.left) / pageScaleX + 2) + "px";
      fragment.style.height = ((line.bottom - line.top) / pageScaleY + 2) + "px";
      group.appendChild(fragment);
    });
    pageInfo.answerHighlightLayer.appendChild(group);
    const sentenceTop = Math.min(...lineRects.map(rect => rect.top));
    window.scrollTo({ top: Math.max(0, window.scrollY + sentenceTop - 145), behavior: "smooth" });
    setStatus("تم الانتقال إلى الجملة التي توضح الإجابة، وتم تظليل الجملة كاملة.");
    return true;
  }
  window.showEvidenceSentence = showEvidenceSentence;

  function highlightSpokenWord(sentenceIndex, wordIndex) {
    clearHighlight();
    const sentence = sentences[sentenceIndex];
    if (!sentence) return false;
    const pageInfo = pageNodes.find(info => info.number === Number(sentence.page));
    const tokens = pageInfo?.model?.sentenceMatches.get(sentenceIndex);
    if (!pageInfo || !tokens?.length || wordIndex < 0 || wordIndex >= tokens.length) return false;
    const success = addWordHighlight(pageInfo, tokens[wordIndex]);
    if (!success) {
      setStatus("تعذر تحديد موضع الكلمة الحالية بدقة في الصفحة الأصلية.");
      return false;
    }
    currentWordIndex = wordIndex;
    return true;
  }

  function highlightSentence(index) {
    // Before the first speech boundary, show only the first spoken word.
    return highlightSpokenWord(index, 0);
  }

  function spokenWordIndex(sentenceText, charIndex) {
    const pattern = /[a-z0-9ﬁﬂ]+(?:['’][a-zﬁﬂ]+)?/gi;
    const matches = Array.from(String(sentenceText || "").matchAll(pattern));
    if (!matches.length) return -1;
    const position = Math.max(0, Number(charIndex) || 0);
    let found = matches.findIndex(match => position >= match.index && position < match.index + match[0].length);
    if (found < 0) found = matches.findIndex(match => match.index >= position);
    return found < 0 ? matches.length - 1 : found;
  }

  const getRate = () => {
    const rate = Math.min(1, Math.max(0.25, Number(speed?.value || 1)));
    if (speedValue) speedValue.value = rate.toFixed(2) + "×";
    return rate;
  };

  function speakFrom(index, token, startWordIndex = 0) {
    if (!supported || token !== queueToken || index >= sentences.length) {
      if (index >= sentences.length) {
        currentIndex = -1;
        clearHighlight();
        setStatus("انتهى الاستماع إلى القطعة كاملة.");
      }
      return;
    }
    currentIndex = index;
    const sentenceText = sentences[index].text;
    const words = Array.from(sentenceText.matchAll(/[a-z0-9ﬁﬂ]+(?:['’][a-zﬁﬂ]+)?/gi));
    const firstWord = words[startWordIndex];
    if (!firstWord || !highlightSpokenWord(index, startWordIndex)) return;

    // Start the utterance at the tapped word itself. Speech boundary offsets
    // are relative to this substring, so translate them back to sentence offsets.
    const startChar = firstWord.index;
    const spokenText = sentenceText.slice(startChar);
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.lang = "en-US";
    utterance.rate = getRate();
    activeUtterance = utterance;
    utterance.onstart = () => {
      if (token === queueToken && activeUtterance === utterance) {
        highlightSpokenWord(index, startWordIndex);
      }
    };
    utterance.onboundary = event => {
      // Ignore late events from a sentence that has already ended. Checking
      // only queueToken is insufficient because the queue token is shared
      // by every sentence in one continuous playback session.
      if (token !== queueToken || activeUtterance !== utterance || event.name !== "word") return;
      const wordIndex = spokenWordIndex(sentenceText, startChar + event.charIndex);
      if (wordIndex >= startWordIndex) highlightSpokenWord(index, wordIndex);
    };
    utterance.onend = () => {
      if (token !== queueToken || activeUtterance !== utterance) return;
      activeUtterance = null;
      speakFrom(index + 1, token, 0);
    };
    utterance.onerror = event => {
      if (token !== queueToken || activeUtterance !== utterance ||
          event.error === "canceled" || event.error === "interrupted") return;
      activeUtterance = null;
      setStatus("توقف النطق بسبب مشكلة في خدمة الصوت. يمكنك الضغط على تشغيل للمحاولة مجددًا.");
    };
    setStatus("يُنطق النص الأصلي من الكلمة المحددة — الجملة " + (index + 1) + " من " + sentences.length + ".");
    synth.speak(utterance);
  }

  function startAt(index, wordIndex = 0) {
    if (!supported || !pdfDocument || !sentences.length) return;
    queueToken++;
    activeUtterance = null;
    synth.cancel();
    pageNodes.forEach(info => info.answerHighlightLayer?.replaceChildren());
    speakFrom(Math.max(0, index), queueToken, Math.max(0, wordIndex));
  }

  function readTokenText(pageInfo, token) {
    const node = pageInfo.model.textDivs[token.itemIndex]?.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE ||
        token.start < 0 || token.end > node.length || token.end <= token.start) return "";
    const range = document.createRange();
    try {
      range.setStart(node, token.start);
      range.setEnd(node, token.end);
      return range.toString();
    } catch {
      return "";
    }
  }

  function positionSelectionPanel(pageInfo, sentenceIndex) {
    if (!selectedWordPanel) return;
    const tokens = pageInfo.model?.sentenceMatches.get(sentenceIndex) || [];
    const rects = [];
    for (const token of tokens) {
      const node = pageInfo.model.textDivs[token.itemIndex]?.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) continue;
      const range = document.createRange();
      try {
        range.setStart(node, token.start);
        range.setEnd(node, token.end);
        rects.push(...Array.from(range.getClientRects()).filter(rect => rect.width && rect.height));
      } catch {}
    }
    if (!rects.length) return;
    const pageRect = pageInfo.root.getBoundingClientRect();
    const scaleX = pageRect.width / Math.max(1, pageInfo.root.offsetWidth);
    const scaleY = pageRect.height / Math.max(1, pageInfo.root.offsetHeight);
    const bottom = Math.max(...rects.map(rect => rect.bottom));
    const sentenceLeft = Math.min(...rects.map(rect => rect.left));
    const sentenceRight = Math.max(...rects.map(rect => rect.right));
    const sentenceCenter = (sentenceLeft + sentenceRight) / 2;
    const pageWidth = pageInfo.root.offsetWidth;
    const maxPanelWidth = Math.max(1, Math.min(360, pageWidth - 16));
    const sentenceWidth = (sentenceRight - sentenceLeft) / Math.max(0.001, scaleX);
    const panelWidth = Math.min(maxPanelWidth, Math.max(Math.min(180, maxPanelWidth), sentenceWidth));
    const panelLeft = Math.max(8, Math.min(
      pageWidth - panelWidth - 8,
      (sentenceCenter - pageRect.left) / Math.max(0.001, scaleX) - panelWidth / 2
    ));
    selectedWordPanel.style.position = "absolute";
    selectedWordPanel.style.left = panelLeft + "px";
    selectedWordPanel.style.right = "auto";
    selectedWordPanel.style.width = panelWidth + "px";
    selectedWordPanel.style.maxWidth = "none";
    selectedWordPanel.style.top = ((bottom - pageRect.top) / Math.max(0.001, scaleY) + 8) + "px";
    selectedWordPanel.style.zIndex = "8";
    if (selectedWordPanel.parentElement !== pageInfo.root) pageInfo.root.appendChild(selectedWordPanel);
  }

  function showSelectedSentence(pageInfo, sentenceIndex) {
    const sentence = sentences[sentenceIndex];
    if (!sentence || !selectedWordPanel || !selectedWordText) return;
    selectedWordState = { pageInfo, sentenceIndex, wordIndex: -1, word: "", sentence: sentence.text };
    selectedWordText.textContent = "الجملة المحددة";
    listenSelectedWord.textContent = "🔊 استمع للجملة كاملة";
    translateSelectedWord.textContent = "ترجمة الجملة كاملة";
    if (selectedWordTranslation) {
      selectedWordTranslation.hidden = true;
      selectedWordTranslation.textContent = "";
    }
    selectedWordPanel.hidden = false;
    positionSelectionPanel(pageInfo, sentenceIndex);
    highlightSelectedSentence(pageInfo, sentenceIndex);
  }

  function showSelectedWord(pageInfo, sentenceIndex, wordIndex) {
    const tokens = pageInfo.model?.sentenceMatches.get(sentenceIndex);
    const token = tokens?.[wordIndex];
    const word = token ? readTokenText(pageInfo, token) : "";
    if (!word || !selectedWordPanel || !selectedWordText) return;
    selectedWordState = { pageInfo, sentenceIndex, wordIndex, word, sentence: sentences[sentenceIndex]?.text || "" };
    selectedWordText.textContent = word;
    listenSelectedWord.textContent = "🔊 استمع للكلمة";
    translateSelectedWord.textContent = "ترجمة الكلمة";
    if (selectedWordTranslation) {
      selectedWordTranslation.hidden = true;
      selectedWordTranslation.textContent = "";
    }
    selectedWordPanel.hidden = false;
    positionSelectionPanel(pageInfo, sentenceIndex);
  }

  function highlightSelectedSentence(pageInfo, sentenceIndex) {
    const tokens = pageInfo.model?.sentenceMatches.get(sentenceIndex) || [];
    const rects = [];
    for (const token of tokens) {
      const node = pageInfo.model.textDivs[token.itemIndex]?.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) continue;
      const range = document.createRange();
      try {
        range.setStart(node, token.start);
        range.setEnd(node, token.end);
        rects.push(...Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0));
      } catch {}
    }
    if (!rects.length) return;
    const pageRect = pageInfo.root.getBoundingClientRect();
    const scaleX = pageRect.width / Math.max(1, pageInfo.root.offsetWidth);
    const scaleY = pageRect.height / Math.max(1, pageInfo.root.offsetHeight);
    const lines = [];
    rects.sort((a,b)=>a.top-b.top||a.left-b.left);
    for (const rect of rects) {
      let line = lines.find(item=>Math.abs(item.top-rect.top)<=Math.max(3,rect.height*.3));
      if (!line) lines.push({top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right});
      else { line.top=Math.min(line.top,rect.top); line.bottom=Math.max(line.bottom,rect.bottom); line.left=Math.min(line.left,rect.left); line.right=Math.max(line.right,rect.right); }
    }
    pageInfo.highlightLayer.replaceChildren();
    for (const line of lines) {
      const mark=document.createElement("span");
      mark.className="sentence-highlight";
      mark.style.left=((line.left-pageRect.left)/scaleX)+"px";
      mark.style.top=((line.top-pageRect.top)/scaleY)+"px";
      mark.style.width=((line.right-line.left)/scaleX)+"px";
      mark.style.height=((line.bottom-line.top)/scaleY)+"px";
      pageInfo.highlightLayer.appendChild(mark);
    }
  }

  function speakSelectedWord() {
    if (!supported || !selectedWordState) return;
    const { sentenceIndex, wordIndex, word } = selectedWordState;
    if (wordIndex < 0) {
      startAt(sentenceIndex, 0);
      return;
    }
    queueToken++;
    const token = queueToken;
    activeUtterance = null;
    synth.cancel();
    currentIndex = sentenceIndex;
    if (!highlightSpokenWord(sentenceIndex, wordIndex)) return;
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = "en-US";
    utterance.rate = getRate();
    activeUtterance = utterance;
    utterance.onstart = () => {
      if (token === queueToken && activeUtterance === utterance) {
        highlightSpokenWord(sentenceIndex, wordIndex);
      }
    };
    utterance.onend = () => {
      if (token !== queueToken || activeUtterance !== utterance) return;
      activeUtterance = null;
      currentIndex = -1;
      clearHighlight();
      setStatus("انتهى نطق الكلمة المحددة.");
    };
    utterance.onerror = event => {
      if (token !== queueToken || activeUtterance !== utterance ||
          event.error === "canceled" || event.error === "interrupted") return;
      activeUtterance = null;
      currentIndex = -1;
      clearHighlight();
      setStatus("تعذر نطق الكلمة المحددة. حاول مرة أخرى.");
    };
    setStatus("يُنطق الآن: " + word);
    synth.speak(utterance);
  }

  function translateSelectedWordValue() {
    if (!selectedWordState || !selectedWordTranslation) return;
    if (selectedWordState.wordIndex < 0) {
      const translations = config.sentenceTranslations || {};
      selectedWordTranslation.textContent = translations[sentences[selectedWordState.sentenceIndex]?.id] || "لا تتوفر ترجمة هذه الجملة حاليًا.";
    } else {
      const dictionary = config.wordMeanings || {};
      const word = selectedWordState.word;
      const key = normalizeToken(word).replace(/'s$/, "");
      let meaning = dictionary[key];
      if (!meaning && key.includes("-")) meaning = key.split("-").map(part => dictionary[part]).filter(Boolean).join(" – ");
      selectedWordTranslation.textContent = meaning ? word + " = " + meaning : "لا تتوفر ترجمة لهذه الكلمة في قاموس الدرس حاليًا.";
    }
    selectedWordTranslation.hidden = false;
  }

  async function initialize() {
    if (!window.pdfjsLib || !pdfUrl) {
      setStatus("تعذر تشغيل عارض صفحات الكتاب. افتح ملف الكتاب الأصلي من الرابط أعلاه.");
      return;
    }
    try {
      setStatus("جارٍ تحميل ملف الكتاب الأصلي…");
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        new URL("./vendor/pdf.worker.min.js", window.location.href).href;
      pdfDocument = await window.pdfjsLib.getDocument({
        url: pdfUrl,
        withCredentials: false,
        disableRange: true,
        disableStream: true
      }).promise;
      if (pdfDocument.numPages < 2) throw new Error("ملف المصدر لا يحتوي على الصفحتين المطلوبتين.");
      for (const pageInfo of pageNodes) await renderPage(pageInfo);
      const missing = sentences.filter(sentence => {
        const info = pageNodes.find(item => item.number === Number(sentence.page));
        return !info?.model || !locateSentenceTokens(sentence, info.model.tokens).length;
      });
      setButtons(supported);
      getRate();
      if (missing.length) {
        setStatus("تم عرض الصفحتين الأصليتين. تعذر ربط " + missing.length +
          " جمل بمواضعها النصية؛ لن يظهر لها تظليل تخميني.");
      } else if (!supported) {
        setStatus("الصفحتان الأصليتان جاهزتان. يمكنك الضغط على النص لتحديد الجملة، لكن هذا المتصفح لا يدعم النطق الصوتي.");
      } else {
        setStatus("الصفحتان الأصليتان جاهزتان. اضغط أي جملة في الصفحة للاستماع إليها، أو استخدم أزرار التشغيل.");
      }
      const hash = decodeURIComponent(location.hash.slice(1));
      if (hash.startsWith("sentence-")) showEvidenceSentence(hash.slice("sentence-".length));
      lastWidth = Math.max(260, (pageNodes[0].root.parentElement?.clientWidth || 900) - 28);
    } catch (error) {
      console.error("Original textbook PDF could not be rendered:", error);
      setStatus("تعذر تحميل ملف الكتاب داخل العارض. افتح ملف الكتاب الأصلي من الرابط أعلاه؛ لم نعرض نصًا بديلًا.");
      setButtons(false);
    }
  }

  listenSelectedWord?.addEventListener("click", speakSelectedWord);
  translateSelectedWord?.addEventListener("click", translateSelectedWordValue);
  backToReading?.addEventListener("click", () => {
    selectedWordState = null;
    if (selectedWordPanel) selectedWordPanel.hidden = true;
    if (selectedWordTranslation) {
      selectedWordTranslation.hidden = true;
      selectedWordTranslation.textContent = "";
    }
    if (selectedWordText) selectedWordText.textContent = "";
    pageNodes.forEach(info => info.highlightLayer?.replaceChildren());
  });
  playButton?.addEventListener("click", () => startAt(0));
  pauseButton?.addEventListener("click", () => {
    if (synth?.speaking) {
      synth.pause();
      setStatus("الصوت متوقف مؤقتًا. اضغط متابعة للاستكمال.");
    }
  });
  resumeButton?.addEventListener("click", () => {
    if (synth?.paused) {
      synth.resume();
      setStatus("تمت متابعة النطق.");
    }
  });
  stopButton?.addEventListener("click", () => {
    queueToken++;
    activeUtterance = null;
    synth?.cancel();
    currentIndex = -1;
    clearHighlight();
    setStatus("تم إيقاف الاستماع.");
  });
  speed?.addEventListener("input", () => {
    const rate = getRate();
    if (currentIndex >= 0 && synth?.speaking) {
      setStatus("تم تغيير السرعة. أُعيد تشغيل الجملة الحالية بالسرعة الجديدة.");
      startAt(currentIndex);
    } else {
      setStatus("سرعة الصوت: " + rate.toFixed(2) + "×.");
    }
  });
  window.addEventListener("resize", () => {
    if (!pdfDocument) return;
    window.clearTimeout(resizeHandle);
    resizeHandle = window.setTimeout(async () => {
      const width = Math.max(260, (pageNodes[0].root.parentElement?.clientWidth || 900) - 28);
      if (Math.abs(width - lastWidth) < 4) return;
      lastWidth = width;
      try {
        for (const pageInfo of pageNodes) await renderPage(pageInfo);
        if (currentIndex >= 0) highlightSpokenWord(currentIndex, currentWordIndex);
      } catch (error) {
        console.error("Page resize failed:", error);
      }
    }, 180);
  });
  window.playEvidenceSentence = id => {
    const index = sentences.findIndex(sentence => String(sentence.id) === String(id));
    if (index >= 0) startAt(index);
  };
  getRate();
  initialize();
})();