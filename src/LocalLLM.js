/*
 * LocalLLM.js (ESM)
 *
 * Как подключить:
 * <script type="module" src="https://halchat.halwarsing.net/resources/js/ai/LocalLLM.js"></script>
 *
 * Требования для многопоточного WASM:
 *   На HTML-страницу отдай заголовки: COOP: same-origin, COEP: require-corp.
 *   Для wasm отдай CORP: cross-origin и правильный MIME: application/wasm.
 */



export class HalChatLocalLLM {
  /**
   * @param {Object} opts
   * @param {string} [opts.wllamaModuleUrl]  URL до /esm/wllama.js (локально на твоём сервере)
   * @param {{single:string,multi:string}} [opts.wasmPaths]  Пути к wasm (single/multi)
   * @param {any} [opts.wllama]  Уже импортированный класс Wllama (если не хочешь динамический import)
   * @param {number} [opts.parallelDownloads]
   */
  constructor(opts = {}) {
    this.opts = opts;
    this.core = null;   // экземпляр Wllama
    this.loaded = false;
  }

  async #ensureCore() {
    if (this.core) return;

    let WllamaCtor = this?.opts?.wllama;
    if (!WllamaCtor) {
      const moduleUrl = this?.opts?.wllamaModuleUrl;
      if (!moduleUrl) {
        throw new Error('[HalchatLocalLLM] Укажи opts.wllamaModuleUrl ИЛИ передай opts.wllama (класс Wllama).');
      }
      const mod = await import(moduleUrl);
      WllamaCtor = mod.Wllama;
      if (!WllamaCtor) throw new Error('[HalchatLocalLLM] В модуле нет экспорта Wllama: ' + moduleUrl);
    }

    const single = this?.opts?.wasmPaths?.single;
    const multi  = this?.opts?.wasmPaths?.multi;
    if (!single || !multi) {
      throw new Error('[HalchatLocalLLM] Укажи wasmPaths.single и wasmPaths.multi (локальные пути к wasm).');
    }

    this.core = new WllamaCtor(
      {
        'single-thread/wllama.wasm': single,
        'multi-thread/wllama.wasm': multi,
      },
      { parallelDownloads: this.opts.parallelDownloads ?? 4 }
    );
  }

  buildWllamaCfg(opt, progressCallback) {
    const cfg = {
      useCache: opt.useCache ?? true,
      n_threads: opt.n_threads,
      n_ctx: opt.n_ctx,
      n_batch: opt.n_batch,
      seed: opt.seed,
    };

    if (progressCallback) {
      cfg.progressCallback = progressCallback;
    }

    return cfg;
  }

  /**
   * Загрузка модели с кэшем и прогрессом
   * @param {object} w      – wllama инстанс
   * @param {object} src    – { url: 'https://...' }
   * @param {object} opt    – { useCache, n_threads, n_ctx, n_batch, seed, progress }
   */
  async loadModelWithCache(w, src, opt = {}) {
    const url = src.url;
    const useCache = opt.useCache ?? true;
    const progress = opt.progress || (() => {});
    const headers = {
      'User-Code': getCookie('uid') || ''
    };

    const hasCacheAPI = typeof caches !== 'undefined';
    const allowCache = useCache && hasCacheAPI;
    const cacheName = 'wllama-model-cache-v1';

    console.log(allowCache);

    // === 1. Попробовать взять из кэша ===
    if (allowCache) {
      const cache = await caches.open(cacheName);
      const cachedResp = await cache.match(url);

      if (cachedResp) {
        const buf = await cachedResp.clone().arrayBuffer();
        const total = buf.byteLength;

        // Сразу 100%, источник — кэш
        progress({
          loaded: total,
          total,
          pct: 100,
          fromCache: true,
        });

        const blob = new Blob([buf], { type: 'application/octet-stream' });
        const cfg = this.buildWllamaCfg(opt, null); // без внутреннего прогресса, он уже 100%

        await w.loadModel([blob], cfg);
        return;
      }
    }

    // === 2. Если кэш использовать нельзя, но есть w.loadModelFromUrl — используем его ===
    if (!allowCache && typeof w.loadModelFromUrl === 'function') {
      const cfg = this.buildWllamaCfg(opt, (st) => {
        const pct = st && st.total ? Math.round((st.loaded / st.total) * 100) : 0;
        progress({
          loaded: st.loaded,
          total: st.total,
          pct,
          fromCache: false,
        });
      });

      cfg.headers = headers;

      await w.loadModelFromUrl(url, cfg);
      return;
    }

    const newUrl=new URL(url);
    newUrl.searchParams.set("isJson","1");

    // === 3. Нет кэша или он пуст — качаем сами с прогрессом и кладём в кэш ===
    const resj = await fetch(newUrl, {
      method: 'GET',
      mode:'cors',
      credentials: 'include',
    });

    if (!resj.ok) {
      throw new Error(`Ошибка загрузки модели: HTTP ${resj.status}`);
    }

    const jsonData=await resj.json();
    if(jsonData['errorCode']!==0) {
      throw new Error(`Ошибка загрузки модели: HD ${jsonData.errorCode}:${jsonData.error}`);
    }

    const res=await fetch(jsonData['url'],{
      method:'GET',
      credentials:'omit'
    });

    if (!res.ok) {
      throw new Error(`Ошибка загрузки модели: HTTP ${res.status}`);
    }

    const contentLength = res.headers.get('content-length');
    const total = contentLength ? parseInt(contentLength, 10) : 0;

    const reader = res.body && res.body.getReader ? res.body.getReader() : null;
    const chunks = [];
    let loaded = 0;

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        chunks.push(value);
        loaded += value.byteLength;

        progress({
          loaded,
          total,
          pct: total ? Math.round((loaded / total) * 100) : 0,
          fromCache: false,
        });
      }
    } else {
      // Фоллбек, если стримов нет
      const buf = await res.arrayBuffer();
      chunks.push(new Uint8Array(buf));
      loaded = buf.byteLength;

      progress({
        loaded,
        total: loaded,
        pct: 100,
        fromCache: false,
      });
    }

    const blob = new Blob(chunks, { type: 'application/octet-stream' });

    // Пишем в CacheStorage, если можно
    if (allowCache) {
      try {
        console.log(cacheName,url);
        const cache = await caches.open(cacheName);
        const respToCache = new Response(blob, {
          headers: { 'Content-Type': 'application/octet-stream' },
        });
        // Специальный Request не обязателен, URL достаточно
        await cache.put(url, respToCache);
      } catch (e) {
        // Если браузер выкинул по квоте — просто молча продолжаем без кэша
        console.warn('Model caching failed:', e);
      }
    }

    const cfg = this.buildWllamaCfg(opt, null); // прогресс загрузки мы уже отдали сами
    await w.loadModel([blob], cfg);
  }

  /**
   * Загрузка модели из разных источников
   * @param {{kind:'hf',repo:string,file:string}|{kind:'url',url:string}|{kind:'urls',urls:string[]}|{kind:'files',files:FileList|Blob[]}} src
   * @param {{useCache?:boolean,n_threads?:number,n_ctx?:number,n_batch?:number,seed?:number,progress?:(p:{loaded:number,total?:number,pct:number})=>void}} [opt]
   */
  async load(src, opt = {}) {
    await this.#ensureCore();
    const w = this.core;

    const cfg = {
      useCache: opt.useCache ?? true,
      n_threads: opt.n_threads,
      n_ctx: opt.n_ctx,
      n_batch: opt.n_batch,
      seed: opt.seed,
      progressCallback: (st) => {
        const pct = st && st.total ? Math.round((st.loaded / st.total) * 100) : 0;
        opt.progress && opt.progress({ loaded: st.loaded, total: st.total, pct });
      },
    };

    if (src.kind === 'hf') {
      await w.loadModelFromHF(src.repo, src.file, cfg);
    } else if (src.kind === 'url') {
      if (typeof w.loadModelFromUrl === 'function') {
        await this.loadModelWithCache(w, src, {
          useCache: opt.useCache??true,
          n_threads: opt.n_threads,
          n_ctx: opt.n_ctx,
          n_batch: opt.n_batch,
          seed: opt.seed,
          progress: opt.progress, // сюда прилетит { loaded, total, pct, fromCache }
        });

        //await w.loadModelFromUrl(src.url, cfg); } else { const blob = await (await fetch(src.url,{method:'GET',mode:'no-cors',credentials:'include'})).blob(); await w.loadModel([blob], cfg); } }
      }
    } else if (src.kind === 'urls') {
      if (typeof w.loadModelFromUrl === 'function') {
        for (const u of src.urls) await w.loadModelFromUrl(u, cfg);
      } else {
        const blobs = [];
        for (const u of src.urls) blobs.push(await (await fetch(u)).blob());
        await w.loadModel(blobs, cfg);
      }
    } else if (src.kind === 'files') {
      const list = Array.isArray(src.files) ? src.files : Array.from(src.files);
      await w.loadModel(list, cfg); // Blob[]/File[]
    } else {
      throw new Error('[HalchatLocalLLM] Unknown load source');
    }

    this.loaded = true;
  }

  async unload() {
    if (this.core && typeof this.core.unload === 'function') {
      try { this.core.unload(); } catch {}
    }
    this.loaded = false;
  }

  /**
   * Генерация чата — поток
   * @param {{role:'system'|'user'|'assistant',content:string}[]} messages
   * @param {{template?:'qwen-chat'|'raw',temperature?:number,top_k?:number,top_p?:number,maxNewTokens?:number,stop?:string[]}} [opt]
   */
  async *generateChatStream(messages, opt = {}) {
    this.#assertLoaded();
    const w = this.core;
    var prompt = this.#renderChatPrompt(messages, opt.template || 'qwen-chat');

    const t0 = performance.now();
    let emitted = 0;

    if (typeof w.createChatCompletion === 'function') {
      //[ { role: 'user', content: prompt } ],
      const it = await w.createChatCompletion(
        messages,
        {
          stream: true,
          nPredict: opt.maxNewTokens ?? 192,
          sampling: { temp: opt.temperature ?? 0.25, top_k: opt.top_k ?? 40, top_p: opt.top_p ?? 0.9 },
          stopPrompts: opt.stop,
        }
      );
      for await (const chunk of it) {
        const text  = chunk.currentText ?? chunk.text ?? '';
        const delta = chunk.delta ?? '';
        emitted++;
        const dt = (performance.now() - t0) / 1000;
        yield { text, delta, tokensPerSec: emitted / Math.max(dt, 0.001) };
      }
      return;
    }

    // Фолбэк: без стрима — одним куском
    const text = await w.createCompletion(prompt, {
      nPredict: opt.maxNewTokens ?? 192,
      sampling: { temp: opt.temperature ?? 0.25, top_k: opt.top_k ?? 40, top_p: opt.top_p ?? 0.9 },
      stopPrompts: opt.stop,
    });
    yield { text };
  }

  /**
   * Генерация по одному промпту — поток
   */
  async *generatePromptStream(prompt, opt = {}) {
    this.#assertLoaded();
    const w = this.core;

    const t0 = performance.now();
    let emitted = 0;

    if (typeof w.createCompletionStream === 'function') {
      const it = await w.createCompletionStream(prompt, {
        nPredict: opt.maxNewTokens ?? 192,
        sampling: { temp: opt.temperature ?? 0.25, top_k: opt.top_k ?? 40, top_p: opt.top_p ?? 0.9 },
        stopPrompts: opt.stop,
      });
      for await (const chunk of it) {
        const text  = chunk.currentText ?? chunk.text ?? '';
        const delta = chunk.delta ?? '';
        emitted++;
        const dt = (performance.now() - t0) / 1000;
        yield { text, delta, tokensPerSec: emitted / Math.max(dt, 0.001) };
      }
      return;
    }

    const text = await w.createCompletion(prompt, {
      nPredict: opt.maxNewTokens ?? 192,
      sampling: { temp: opt.temperature ?? 0.25, top_k: opt.top_k ?? 40, top_p: opt.top_p ?? 0.9 },
      stopPrompts: opt.stop,
    });
    yield { text };
  }

  /** Синхронизаторы: вернуть целиком */
  async generateChat(messages, opt = {}) {
    let out = '';
    for await (const c of this.generateChatStream(messages, opt)) out = c.text;
    return out;
  }
  async generatePrompt(prompt, opt = {}) {
    let out = '';
    for await (const c of this.generatePromptStream(prompt, opt)) out = c.text;
    return out;
  }

  // ——— helpers ———
  #renderChatPrompt(msgs, template) {
    if (template === 'raw') {
      return msgs.map(m => `${m.role.toUpperCase()}
${m.content}\n`).join('\n');
    }
    const parts = [];
    for (const m of msgs) parts.push(`<|im_start|>${m.role}
${m.content}<|im_end|>`);
    parts.push('<|im_start|>assistant\n');
    return parts.join('\n');
  }

  #assertLoaded() {
    if (!this.loaded) throw new Error('Model is not loaded. Call load(...) first.');
  }
}
