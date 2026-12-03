(() => {
  'use strict';

  const sentenceTranslations = [
    'مرحبًا يا عمر، ماذا تفعل؟',
    'أنا أوقف المنبّه.',
    'ما هذا بحق السماء؟',
    'إنه منبّه الهليكوبتر الطائر الجديد. يعمل ببطاريات قابلة لإعادة الشحن! إنه أفضل منبّه امتلكته على الإطلاق.',
    'كيف يعمل؟',
    'كما ترى، الجزء العلوي، أي جزء الطيران، يوضع على قاعدة. يتم ضبط المنبّه، وعندما يرنّ، يطير الجزء العلوي بعيدًا عن القاعدة. وقد صُمّم ليطير حتى يجعلك تنهض، وتلتقطه، وتعيده إلى قاعدته.',
    'ولماذا هو هنا؟',
    'حسنًا، أنت تعرف كيف يكون الأمر عندما يكون لديك الكثير لتنجزه في العمل، وعليك أيضًا حضور الاجتماعات. ليس لديّ مساعد، لذا إذا كنت أعمل على مشروع مهم فإنني أنسى. يمكن للمنبّه الطائر حل المشكلة. أضبطه قبل أي اجتماع أو مؤتمر لديّ، ولا داعي للقلق. ما رأيك؟'
  ];

  const wordTranslations = {
    a:'أداة تنكير', alarm:'منبّه', also:'أيضًا', am:'أكون', an:'أداة تنكير',
    and:'و', any:'أيّ', are:'تكون', assistant:'مساعد', at:'في', attend:'يحضر',
    back:'إلى الخلف / مرة أخرى', base:'قاعدة', batteries:'بطاريات', best:'الأفضل',
    can:'يستطيع', catch:'يمسك', clock:'ساعة', conference:'مؤتمر', do:'يفعل',
    does:'يفعل', "don't":'لا', earth:'الأرض', ever:'على الإطلاق', flies:'يطير',
    fly:'يطير', flying:'طائر', for:'من أجل', forget:'ينسى', get:'ينهض / يحصل على',
    goes:'يذهب / يرنّ', had:'كان لديه', have:'لديه', helicopter:'مروحية',
    here:'هنا', hi:'مرحبًا', how:'كيف', i:'أنا', "i'm":'أنا', "i've":'لقد',
    if:'إذا', important:'مهم', in:'في', is:'يكون', it:'هو / إنه',
    "it's":'إنه', its:'الخاص به', know:'يعرف', lot:'الكثير', made:'صُنع',
    make:'يجعل', meeting:'اجتماع', meetings:'اجتماعات', my:'الخاص بي',
    new:'جديد', off:'إيقاف / بعيدًا', omar:'عمر', on:'على', or:'أو',
    order:'ترتيب / لكي', other:'آخر', part:'جزء', placed:'يوضع',
    problem:'مشكلة', project:'مشروع', put:'يضع', rechargeable:'قابلة لإعادة الشحن',
    runs:'يعمل', see:'يرى', set:'يضبط', so:'لذلك', solve:'يحل', that:'ذلك',
    the:'الـ', think:'يفكر / يعتقد', time:'وقت', to:'إلى / أن', top:'علوي',
    turning:'يدير / يوقف', up:'إلى الأعلى', well:'حسنًا', what:'ماذا',
    when:'عندما', why:'لماذا', words:'كلمات', work:'عمل / يعمل',
    working:'يعمل', worry:'يقلق', you:'أنت'
  };

  const panel = document.getElementById('selection-panel');
  const selectedText = document.getElementById('selected-text');
  const translation = document.getElementById('selection-translation');
  const listenButton = document.getElementById('selection-listen');
  const translateButton = document.getElementById('selection-translate');
  const backButton = document.getElementById('selection-back');
  const image = page.querySelector('img');
  let selectedSentence = -1;
  let selectedWord = null;
  let wordButtons = [];

  function tokensForLine(lineIndex) {
    return Array.from(lines[lineIndex][1].matchAll(/[A-Za-z]+(?:['’][A-Za-z]+)?/g));
  }

  function rowGroups(pixels, width, height) {
    const active = [];
    for (let y = 175; y < Math.min(475, height); y++) {
      let count = 0;
      // The illustration overlaps only the upper dialogue rows; later text extends farther right.
      const rowRight = y < 295 ? 490 : 620;
      for (let x = 98; x < Math.min(rowRight, width); x++) {
        const p = (y * width + x) * 4;
        const lum = .299 * pixels[p] + .587 * pixels[p + 1] + .114 * pixels[p + 2];
        if (pixels[p + 3] > 0 && lum < 155) count++;
      }
      if (count >= 3) active.push(y);
    }
    const groups = [];
    for (const y of active) {
      const last = groups[groups.length - 1];
      if (!last || y - last.bottom > 3) groups.push({ top: y, bottom: y });
      else last.bottom = y;
    }
    return groups.filter(g => g.bottom - g.top <= 16);
  }

  function inkRuns(pixels, width, row, tolerance) {
    const runs = [];
    let start = -1, lastInk = -1;
    const rowRight = row.bottom < 295 ? 490 : 620;
    for (let x = 98; x < Math.min(rowRight, width); x++) {
      let ink = false;
      for (let y = row.top; y <= row.bottom; y++) {
        const p = (y * width + x) * 4;
        const lum = .299 * pixels[p] + .587 * pixels[p + 1] + .114 * pixels[p + 2];
        if (pixels[p + 3] > 0 && lum < 165) { ink = true; break; }
      }
      if (ink) {
        if (start < 0) start = x;
        lastInk = x;
      } else if (start >= 0 && x - lastInk > tolerance) {
        runs.push({ left: start, right: lastInk + 1 });
        start = -1;
        lastInk = -1;
      }
    }
    if (start >= 0) runs.push({ left: start, right: lastInk + 1 });
    return runs;
  }

  function buildPixelWordRects() {
    if (!image || !image.complete || !image.naturalWidth) return false;
    const width = image.naturalWidth, height = image.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    try { context.drawImage(image, 0, 0, width, height); }
    catch { return false; }
    const pixels = context.getImageData(0, 0, width, height).data;
    const rows = rowGroups(pixels, width, height);
    const expectedRows = [1, 1, 1, 2, 1, 3, 1, 5];
    if (rows.length !== expectedRows.reduce((a, b) => a + b, 0)) return false;

    let chosen = null;
    for (let tolerance = 0; tolerance <= 6; tolerance++) {
      let rowCursor = 0;
      const candidate = [];
      let valid = true;
      for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
        const tokens = tokensForLine(lineIndex);
        const mapped = [];
        for (let r = 0; r < expectedRows[lineIndex]; r++) {
          const row = rows[rowCursor++];
          let runs = inkRuns(pixels, width, row, tolerance);
          // Every dialogue row begins with a printed speaker label; exclude it from word mapping.
          if (r === 0) runs = runs.filter(run => run.left >= 148);
          for (const run of runs) mapped.push({ run, row });
        }
        if (mapped.length !== tokens.length) { valid = false; break; }
        tokens.forEach((token, index) => {
          const item = mapped[index];
          let top = item.row.top, bottom = item.row.bottom + 1;
          for (let y = item.row.top; y <= item.row.bottom; y++) {
            let rowInk = false;
            for (let x = item.run.left; x < item.run.right; x++) {
              const p = (y * width + x) * 4;
              const lum = .299 * pixels[p] + .587 * pixels[p + 1] + .114 * pixels[p + 2];
              if (pixels[p + 3] > 0 && lum < 165) { rowInk = true; break; }
            }
            if (rowInk) { top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
          }
          candidate.push({
            line: lineIndex,
            start: token.index,
            end: token.index + token[0].length,
            x: item.run.left,
            y: top,
            width: item.run.right - item.run.left,
            height: bottom - top
          });
        });
      }
      if (valid && candidate.length) { chosen = candidate; break; }
    }
    if (!chosen) return false;

    wordRects.splice(0, wordRects.length);
    svg.replaceChildren();
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    for (const item of chosen) {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('class', 'word-highlight');
      rect.setAttribute('x', item.x);
      rect.setAttribute('y', item.y);
      rect.setAttribute('width', item.width);
      rect.setAttribute('height', item.height);
      rect.setAttribute('rx', '1.5');
      rect.style.display = 'none';
      svg.append(rect);
      wordRects.push({
        line: item.line, start: item.start, end: item.end, rect
      });
    }
    return true;
  }

  function boundsForSentence(lineIndex) {
    const entries = wordRects.filter(item => item.line === lineIndex);
    if (!entries.length) return null;
    const rects = entries.map(item => ({
      x: Number(item.rect.getAttribute('x')),
      y: Number(item.rect.getAttribute('y')),
      right: Number(item.rect.getAttribute('x')) + Number(item.rect.getAttribute('width')),
      bottom: Number(item.rect.getAttribute('y')) + Number(item.rect.getAttribute('height'))
    }));
    return {
      left: Math.min(...rects.map(r => r.x)),
      top: Math.min(...rects.map(r => r.y)),
      right: Math.max(...rects.map(r => r.right)),
      bottom: Math.max(...rects.map(r => r.bottom))
    };
  }

  function showSentence(lineIndex) {
    stop();
    selectedSentence = lineIndex;
    selectedWord = null;
    clearActive();
    wordRects.filter(item => item.line === lineIndex).forEach(item => {
      item.rect.style.display = '';
    });
    showPanel();
  }

  function showWord(item) {
    stop();
    selectedSentence = item.line;
    selectedWord = item;
    clearActive();
    item.rect.style.display = '';
    showPanel();
  }

  function showPanel() {
    const line = lines[selectedSentence];
    const text = selectedWord
      ? line[1].slice(selectedWord.start, selectedWord.end)
      : line[1];
    selectedText.textContent = line[0] + ': ' + text;
    translation.hidden = true;
    translation.textContent = '';
    translateButton.textContent = 'ترجمة';
    panel.hidden = false;
  }

  function resetSelection() {
    stop();
    selectedSentence = -1;
    selectedWord = null;
    clearActive();
    panel.hidden = true;
    translation.hidden = true;
    translation.textContent = '';
  }

  function installHitAreas() {
    wordButtons.forEach(button => button.remove());
    wordButtons = [];

    spots.forEach((spot, index) => {
      const bounds = boundsForSentence(index);
      if (bounds) {
        const width = image.naturalWidth, height = image.naturalHeight;
        const left = Math.max(0, bounds.left - 2);
        const top = Math.max(0, bounds.top - 2);
        const right = Math.min(width, bounds.right + 2);
        const bottom = Math.min(height, bounds.bottom + 2);
        Object.assign(spot.style, {
          left: (left / width * 100) + '%',
          top: (top / height * 100) + '%',
          width: ((right - left) / width * 100) + '%',
          height: ((bottom - top) / height * 100) + '%',
          zIndex: '1'
        });
      }
      spot.addEventListener('click', event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        showSentence(index);
      }, true);
    });

    const width = image.naturalWidth, height = image.naturalHeight;
    const ordered = [...wordRects].sort((a, b) =>
      a.line - b.line || a.start - b.start
    );
    for (let index = 0; index < ordered.length; index++) {
      const item = ordered[index];
      const x = Number(item.rect.getAttribute('x'));
      const y = Number(item.rect.getAttribute('y'));
      const w = Number(item.rect.getAttribute('width'));
      const h = Number(item.rect.getAttribute('height'));
      const previous = ordered[index - 1];
      const next = ordered[index + 1];
      const previousRight = previous && previous.line === item.line
        ? Number(previous.rect.getAttribute('x')) + Number(previous.rect.getAttribute('width'))
        : 0;
      const nextLeft = next && next.line === item.line
        ? Number(next.rect.getAttribute('x'))
        : width;
      // Divide the whitespace between neighboring words at its midpoint.
      // This keeps enlarged touch targets from covering adjacent words.
      const hitLeft = previous && previous.line === item.line
        ? (previousRight + x) / 2
        : Math.max(0, x - 2);
      const hitRight = next && next.line === item.line
        ? (x + w + nextLeft) / 2
        : Math.min(width, x + w + 2);
      const hit = document.createElement('button');
      hit.type = 'button';
      hit.className = 'word-hit';
      hit.setAttribute('aria-label', 'تحديد كلمة ' + lines[item.line][1].slice(item.start, item.end));
      const hitY = Math.max(0, y - 2);
      const hitW = Math.max(1, hitRight - hitLeft);
      const hitH = Math.min(height - hitY, Math.max(16, h + 4));
      Object.assign(hit.style, {
        left: (hitLeft / width * 100) + '%',
        top: (hitY / height * 100) + '%',
        width: (hitW / width * 100) + '%',
        height: (hitH / height * 100) + '%',
        zIndex: '2'
      });
      hit.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (selectedSentence !== item.line) showSentence(item.line);
        else showWord(item);
      });
      page.append(hit);
      wordButtons.push(hit);
    }
  }

  listenButton.addEventListener('click', () => {
    if (selectedSentence < 0) return;
    if (!selectedWord) {
      speak(selectedSentence);
      return;
    }
    const line = lines[selectedSentence];
    const word = line[1].slice(selectedWord.start, selectedWord.end);
    stop();
    const playbackToken = token;
    controls(true);
    const utterance = new SpeechSynthesisUtterance(word);
    const voice = line[0] === 'Adnan'
      ? voices[0]
      : (voices.find(v => v.voiceURI !== voices[0]?.voiceURI) || voices[0]);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || 'en-US';
    utterance.rate = .88;
    utterance.onstart = () => {
      if (playbackToken !== token) return;
      clearActive();
      selectedWord.rect.style.display = '';
    };
    utterance.onend = () => {
      if (playbackToken !== token) return;
      clearActive();
      selectedWord.rect.style.display = '';
      controls(false);
    };
    utterance.onerror = () => {
      if (playbackToken === token) controls(false);
    };
    speechSynthesis.speak(utterance);
  });

  translateButton.addEventListener('click', () => {
    if (selectedSentence < 0) return;
    if (!translation.hidden) {
      translation.hidden = true;
      translateButton.textContent = 'ترجمة';
      return;
    }
    if (selectedWord) {
      const word = lines[selectedSentence][1].slice(selectedWord.start, selectedWord.end);
      translation.textContent = wordTranslations[word.toLowerCase()] || 'لا تتوفر ترجمة لهذه الكلمة في القاموس المدمج.';
    } else {
      translation.textContent = sentenceTranslations[selectedSentence];
    }
    translation.hidden = false;
    translateButton.textContent = 'إخفاء الترجمة';
  });

  backButton.addEventListener('click', resetSelection);

  function initialize() {
    const accurate = buildPixelWordRects();
    if (!accurate && wordRects.length === 0 && Array.isArray(wordMarks)) {
      lines.forEach((line, lineIndex) => {
        const tokens = tokensForLine(lineIndex);
        const fallbackMarks = wordMarks[lineIndex] || [];
        if (tokens.length !== fallbackMarks.length) return;
        tokens.forEach((token, index) => {
          wordRects.push({
            line: lineIndex,
            start: token.index,
            end: token.index + token[0].length,
            rect: fallbackMarks[index].rect
          });
        });
      });
    }
    installHitAreas();
    if (accurate) {
      status.textContent = 'تم تحديد الكلمات من حدود الحبر في صورة الصفحة الأصلية.';
    } else {
      status.textContent = 'تم تشغيل التحديد باستخدام مواضع الكلمات الاحتياطية؛ يلزم فحصها بصريًا.';
    }
  }

  if (image.complete && image.naturalWidth) initialize();
  else image.addEventListener('load', initialize, { once: true });
})();