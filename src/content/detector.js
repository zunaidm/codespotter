/*
 * CodeSpotter — detection engine
 * ------------------------------------------------------------
 * A pure, DOM-free function that takes a "text run" (the visible text of one
 * block element, with "\n" for real line breaks and U+FFFC for hard
 * boundaries such as an embedded button) and returns the character ranges
 * that look like code.
 *
 *   detect(text, options) -> [{ start, end, kind: 'inline' | 'block', score, rule }]
 *
 * Pipeline
 *   1. Split the run into lines.
 *   2. Line pass: every line gets a code score from whole-line signals
 *      (keywords at line start, trailing ; { }, prompts, indentation, symbol
 *      density, prose density). Neighbouring lines smooth each other, so a
 *      lone "}" or an indented "return x" inside a code group is code too.
 *   3. Inline pass: on prose lines, independent extractors propose candidate
 *      spans with a confidence score (shell commands, statements, calls,
 *      assignments, SQL, HTML tags, JSON, code-shaped tokens...).
 *   4. Context scoring: ambiguous candidates are boosted by cue words
 *      ("run", "install", "terminal"...), by other confident detections in
 *      the same run and by page-level technical context, then filtered by the
 *      sensitivity threshold.
 *
 * The file is UMD-style so the same code runs in the content script and in
 * Node unit tests.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CodeSpotterDetector = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BOUNDARY = '￼';

  const THRESHOLDS = { conservative: 0.75, balanced: 0.6, aggressive: 0.47 };

  // ------------------------------------------------------------------
  // Word lists
  // ------------------------------------------------------------------
  const set = (s) => new Set(s.trim().split(/\s+/));

  /** Common English function words. They end commands and expressions. */
  const STOPWORDS = set(`
    a an the and or but nor so yet then than that this these those there here
    which who whom whose what when where why how is are was were be been being am
    do does did done has have had having will would shall should can could may
    might must to of in on at by for with about against between into onto through
    during before after above below from up down out off over under again further
    once all any both each few more most other some such no not only own same too
    very just also you your yours we our us they them their he she him her his its
    it i me my mine if else because while until as like see now first next finally
    instead inside using via command commands terminal console prompt again
    please let lets make sure way get got want need use used itself himself herself
    themselves yourself myself ourselves something anything everything
    afterwards afterward later already still even again once twice
  `);

  /** Keywords that may legitimately appear inside a scanned expression. */
  const PREFIX_KEYWORDS = set('return new typeof await yield void delete throw lambda async const let var');
  const VALUE_KEYWORDS = set('true false null undefined None True False NaN nil');
  const PY_OPWORDS = set('in is and or not instanceof');

  const KNOWN_MODULES = set(`
    os sys re json math time datetime random numpy np pandas pd matplotlib scipy
    sklearn torch tensorflow tf keras flask django fastapi pytest asyncio
    collections itertools functools typing pathlib subprocess logging argparse csv
    sqlite3 urllib http socket threading requests bs4 selenium playwright pygame
    tkinter pickle hashlib base64 uuid shutil glob unittest dataclasses enum abc
    copy io struct statistics decimal fractions string textwrap pprint traceback
    react vue express lodash axios fs path util crypto events stream child_process
    seaborn plotly openai anthropic boto3 redis pymongo psycopg2 sqlalchemy pydantic
    uvicorn celery scrapy cv2 PIL yaml toml dotenv click rich tqdm
  `);

  const BUILTIN_CALLS = set(`
    print len range str int float list dict set tuple input open map filter zip
    sorted enumerate isinstance super type format printf println alert require
    setTimeout setInterval fetch parseInt parseFloat console main echo exit
    querySelector getElementById addEventListener useState useEffect
  `);

  // Shell commands. STRONG ones are rarely ordinary lowercase English words.
  // WEAK ones are English words too, so their first argument must look
  // unmistakably like a CLI argument (flag, path, quoted string, known
  // subcommand...).
  const STRONG_CMDS = set(`
    npm npx yarn pnpm pip pip3 pipx git docker docker-compose podman kubectl
    minikube terraform ansible ansible-playbook vagrant aws gcloud gsutil az firebase
    heroku vercel netlify ng nvm conda poetry cargo rustup rustc gcc g++ clang
    clang++ javac mvn gradle gradlew dotnet nuget composer pytest tsc deno webpack eslint
    cmake ffmpeg openssl adb fastboot sqlite3 psql mongosh redis-cli systemctl
    journalctl apt-get dnf choco winget powershell pwsh ipconfig ifconfig netsh setx
    taskkill tasklist robocopy xcopy nslookup netstat traceroute ufw iptables chmod
    chown chgrp mkdir rmdir ls cd pwd rm cp mv grep egrep sed awk tar unzip gzip
    gunzip ssh scp rsync curl wget sudo xargs jq uvicorn gunicorn django-admin
    create-react-app nodemon pm2 certbot htpasswd ssh-keygen gpg virtualenv
    pyenv rbenv sdkmanager keytool kubeadm helmfile wsl
  `);
  const WEAK_CMDS = set(`
    go make cat echo source touch head tail less more top kill open start code
    ping dig find sort cut man which time watch test set node java ruby python
    python3 py php brew gem bundle rake helm apt yum pacman snap scoop uv bun
    flutter dart expo vite prettier jest mysql nano vim vi emacs bash zsh sh
    cmd env export alias nginx flask rails hugo jekyll gatsby wc diff du df
    history clear printf unset chmod mongo redis zip
  `);

  const SUBCOMMANDS = {
    npm: 'install i ci run init start test uninstall un update up publish audit link ls list outdated exec cache config login version view pack prune rebuild',
    npx: '*', pnpm: 'install add remove run dev build start test exec dlx create init update',
    yarn: 'add install remove run dev build start test init upgrade global create dlx',
    pip: 'install uninstall freeze list show download wheel check config cache', pip3: 'install uninstall freeze list show download',
    pipx: 'install run uninstall list upgrade', git: 'clone init add commit push pull checkout branch merge rebase status log diff fetch stash reset remote tag config switch restore cherry-pick revert show rm mv bisect blame submodule worktree clean',
    docker: 'run build pull push ps exec images compose stop start rm rmi logs inspect network volume login tag system container image',
    'docker-compose': 'up down build logs ps exec run pull restart',
    kubectl: 'get apply delete describe logs exec create edit rollout port-forward config scale',
    go: 'run build get mod install test fmt vet clean env version work generate',
    make: 'install build clean all test run check dist release',
    brew: 'install uninstall update upgrade list services cask tap search info doctor cleanup',
    gem: 'install uninstall list update build push', bundle: 'install exec update add',
    rake: 'db:migrate db:seed routes test', helm: 'install upgrade uninstall repo list template create package',
    apt: 'install update upgrade remove purge search list autoremove', yum: 'install update remove list',
    pacman: '-S -Syu -R -Q', snap: 'install remove list refresh', scoop: 'install uninstall update bucket',
    uv: 'pip venv run sync add init lock tool python', bun: 'install add run dev build test create x init',
    flutter: 'run build create doctor pub clean test upgrade', dart: 'run pub compile create format analyze test',
    expo: 'start build install init', vite: 'build preview dev', prettier: '--write --check',
    jest: '--watch --coverage', php: 'artisan -v -S -m', flask: 'run shell db', rails: 'new server s generate g db:migrate console c routes',
    python: '-m -c -V --version', python3: '-m -c -V --version', py: '-m -c -3',
    node: '-v --version -e -p --inspect', java: '-jar -version --version -cp',
    cargo: 'build run new test add install check clippy fmt publish init update',
    dotnet: 'new run build test add restore publish watch tool ef',
    conda: 'install create activate deactivate env list update remove',
    poetry: 'install add remove run shell init new update lock build publish',
    ng: 'new serve build generate g test add update', deno: 'run task test fmt lint compile install',
    terraform: 'init plan apply destroy validate fmt output state import', aws: 's3 ec2 configure lambda iam sts cloudformation',
    gcloud: 'auth config compute run app projects', firebase: 'init deploy login serve emulators:start',
    heroku: 'login create logs run apps config', vercel: 'deploy dev login env link', netlify: 'deploy dev login init',
    composer: 'install require update dump-autoload create-project', mvn: 'clean install package test compile',
    gradle: 'build clean test run assemble', systemctl: 'start stop restart status enable disable reload daemon-reload',
    hugo: 'new server', jekyll: 'serve build new', gatsby: 'develop build new', mysql: '-u -h -p', mongo: '--host --port',
    redis: '', nginx: '-t -s', zip: '-r', code: '.'
  };
  for (const k of Object.keys(SUBCOMMANDS)) SUBCOMMANDS[k] = set(SUBCOMMANDS[k] || '_');

  /** English words that are also common 2nd-level subcommands: docker compose up, kubectl get pods */
  const GENERIC_SUBWORDS = set('up down get set list add remove run start stop show new init build push pull out');
  /** Prose verbs that commonly follow a command in documentation ("npm ci installs dependencies"). */
  const PROSE_VERBS = set(`installs runs starts creates builds adds removes returns prints shows opens makes
    sets gets lists does works fails takes gives downloads updates deletes generates compiles launches executes
    checks writes reads uses needs requires means lets helps tells saves loads outputs displays produces
    should will would can could may might must is are was were has have had`);
  const ARTICLES = set('the a an your my our their this that it them his her its these those nothing something everything anything me him us you what how where why');
  /** Programming keywords that are rarely ordinary English; inline only with context. */
  const BARE_KEYWORDS = set('let var const async await yield void null typeof lambda def elif nullptr struct enum instanceof');
  const COMMON_DIRS = set(`src lib bin app api dist build public config components pages utils database
    migrations tests test docs assets static node_modules vendor include scripts routes models views
    controllers templates packages internal cmd pkg etc usr var home tmp opt resources storage www
    htdocs modules services hooks styles images fonts locales spec fixtures`);

  const KNOWN_FLAGS = set('version help verbose force global save save-dev dev prod production watch debug quiet port host recursive dry-run no-cache upgrade user name file output config rm build template typescript legacy-peer-deps');
  const DOT_CMDS = set('code open find cd ls du grep');
  const QUOTE_CMDS = set('echo printf alias export grep');
  const SELF_CONTAINED_CMDS = set('ls pwd clear cls htop whoami ipconfig ifconfig nvidia-smi');

  const CUE_WORDS = /\b(keyword|keywords|scope|scoping|scoped|declaration|statement|operator|hoisting|run|running|type|typing|execute|enter|install|installing|installed|command|commands|terminal|shell|console|cli|call|calls|calling|invoke|import|imports|function|functions|method|methods|variable|variables|class|property|attribute|module|package|packages|library|script|code|syntax|query|snippet|paste|configure|flag|option|parameter|argument|returns|return|prompt|bash|powershell|npm|pip|python|javascript|typescript|java|php|sql|json|html|css|regex|api|endpoint|repo|file|directory|folder|env|define|declare|assign|set)\b/i;

  const CODE_EXT = set(`
    js jsx ts tsx mjs cjs py pyw rb php java kt kts go rs c h cc cpp hpp cs swift
    json jsonc yml yaml toml ini cfg conf env sh bash zsh ps1 psm1 bat cmd sql html
    htm css scss sass less xml md mdx lock gradle vue svelte dart lua pl r ipynb
    dockerfile gitignore txt log csv tsv proto graphql gql tf hcl vim el ex exs erl
    scala clj sol wasm map
  `);
  const TLDS = set(`
    com org net io dev app co uk us edu gov info biz me ai xyz tech site online store
    blog bd in de fr jp cn ru br au ca nl es it ch se no tv cc ly gg to so
  `);
  const NAME_LIKE_FILES = set(`
    node.js vue.js next.js nuxt.js express.js three.js d3.js chart.js react.js
    angular.js ember.js backbone.js alpine.js p5.js anime.js nest.js solid.js
    socket.io deno.land
  `);
  const HTML_TAGS = set(`
    a abbr address area article aside audio b base bdi bdo blockquote body br button
    canvas caption cite code col colgroup data datalist dd del details dfn dialog div
    dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head
    header hr html i iframe img input ins kbd label legend li link main map mark meta
    meter nav noscript object ol optgroup option output p param picture pre progress
    q rp rt ruby s samp script section select slot small source span strong style sub
    summary sup svg table tbody td template textarea tfoot th thead time title tr track
    u ul var video wbr path circle rect g
  `);
  const CSS_PROPS = set(`
    display position color background background-color margin padding border width
    height font-size font-weight font-family line-height text-align flex flex-direction
    justify-content align-items gap grid grid-template-columns z-index opacity overflow
    top left right bottom transform transition box-shadow border-radius cursor
    max-width min-width max-height min-height content visibility float clear
  `);

  // ------------------------------------------------------------------
  // Low-level lexing helpers
  // ------------------------------------------------------------------
  const OPEN = { '(': ')', '[': ']', '{': '}' };
  const IDENT_RE = /^[A-Za-z_$#@][\w$]*/;
  const OPERATOR_RE = /^(===|!==|\*\*=|>>>|<<=|>>=|\.\.\.|\?\?=|\|\|=|&&=|=>|->|::|==|!=|<=|>=|&&|\|\||\?\?|\?\.|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|\*\*|[=+\-*\/%<>!&|^~?:.,;])/;
  const STRONG_OPS = set('=== !== => -> :: == != && || ?? ?. += -= *= /= %= ++ -- <<= >>= **');
  const UNARY = set('! - + ~ ... ++ -- * &');

  // A short stopword ("a", "i") is still an identifier when an operator follows: a === b, i += 1
  const OPERAND_FOLLOW_RE = /^\s*(?:===|!==|==|!=|\+=|-=|\*=|\/=|=(?![=>])|\+\+|--|\[|\.[A-Za-z_$]|\s[+*\/%]\s|\s-\s|<=|>=|\s<\s|\s>\s|&&|\|\|)/;

  function isLineEnd(c) {
    return c === '\n' || c === '\r' || c === BOUNDARY;
  }

  /** Reads a quoted string starting at i. Returns the index after it, or -1. */
  function readString(text, i) {
    const q = text[i];
    let j = i + 1;
    while (j < text.length) {
      const c = text[j];
      if (c === '\\') { j += 2; continue; }
      if (c === q) return j + 1;
      if (isLineEnd(c)) return -1;
      j++;
      if (j - i > 400) return -1;
    }
    return -1;
  }

  /** Reads a balanced (), [] or {} group starting at i on a single line. */
  function readGroup(text, i) {
    const stack = [OPEN[text[i]]];
    let j = i + 1;
    while (j < text.length && stack.length) {
      const c = text[j];
      if (isLineEnd(c)) return -1;
      if (c === '"' || c === '`' || (c === "'" && !/[A-Za-z]/.test(text[j - 1] || ''))) {
        const e = readString(text, j);
        if (e < 0) return -1;
        j = e;
        continue;
      }
      if (OPEN[c]) stack.push(OPEN[c]);
      else if (c === ')' || c === ']' || c === '}') {
        if (stack[stack.length - 1] !== c) return -1;
        stack.pop();
      }
      j++;
      if (j - i > 600) return -1;
    }
    return stack.length ? -1 : j;
  }

  function skipSpaces(text, i) {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === ' ')) i++;
    return i;
  }

  /** Does the token at j look like code (used after python-ish op words)? */
  function codeishAt(text, j) {
    j = skipSpaces(text, j);
    const c = text[j];
    if (!c) return false;
    if (c === '"' || c === "'" || c === '(' || c === '[' || c === '{' || /\d/.test(c)) return true;
    const m = IDENT_RE.exec(text.slice(j, j + 60));
    if (!m) return false;
    const w = m[0];
    if (VALUE_KEYWORDS.has(w)) return true;
    if (/[_$]/.test(w) || /[a-z][A-Z]/.test(w)) return true;
    const after = text[j + w.length];
    return after === '(' || after === '.' || after === '[';
  }

  /**
   * Scans a code expression / statement starting at `start`.
   * Code alternates operands and operators. When two operands touch with no
   * operator between them ("x = 5 apples"), or an English function word
   * appears where an operand is expected, the expression has ended.
   * Returns { end, stats } where end is the last safe index, or null.
   */
  function scanExpr(text, start, opts) {
    opts = opts || {};
    let i = start;
    let expect = 'operand';
    let lastGood = -1;
    let afterMember = false;
    let prevWord = '';
    const st = { operands: 0, ops: 0, strongOps: 0, groups: 0, strings: 0, semicolon: false,
      members: 0, calls: 0, keywords: 0, numbers: 0, braces: 0, assigns: 0 };
    const limit = Math.min(text.length, start + (opts.maxLen || 500));

    while (i < limit) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === ' ') { i++; continue; }
      if (isLineEnd(c)) break;

      if (c === '"' || c === '`' || c === "'") {
        if (expect !== 'operand') break;
        const e = readString(text, i);
        if (e < 0) break;
        st.strings++; st.operands++;
        i = e; lastGood = i; expect = 'operator'; afterMember = false;
        continue;
      }
      if (OPEN[c]) {
        const e = readGroup(text, i);
        if (e < 0) break;
        st.groups++;
        if (c === '{') st.braces++;
        if (expect === 'operator') { if (c === '(') st.calls++; }
        else st.operands++;
        i = e; lastGood = i; expect = 'operator'; afterMember = false;
        continue;
      }
      if (c >= '0' && c <= '9') {
        if (expect !== 'operand') break;
        const m = /^(0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[a-zA-Z]{0,2})/.exec(text.slice(i, i + 40));
        st.numbers++; st.operands++;
        i += m[0].length; lastGood = i; expect = 'operator';
        continue;
      }
      const im = IDENT_RE.exec(text.slice(i, i + 100));
      if (im) {
        const w = im[0];
        if (afterMember) {
          st.operands++;
          i += w.length; lastGood = i; expect = 'operator'; afterMember = false; prevWord = w;
          continue;
        }
        if (expect === 'operator') {
          if (PY_OPWORDS.has(w) && codeishAt(text, i + w.length)) {
            st.ops++; i += w.length; expect = 'operand'; prevWord = w;
            continue;
          }
          break; // two operands touching: the expression ended
        }
        if (VALUE_KEYWORDS.has(w)) {
          st.operands++; st.keywords++;
          i += w.length; lastGood = i; expect = 'operator'; prevWord = w;
          continue;
        }
        if (PREFIX_KEYWORDS.has(w)) {
          st.keywords++; i += w.length; prevWord = w;
          continue;
        }
        if (STOPWORDS.has(w.toLowerCase()) && w !== 'this' && w !== 'self' &&
            !(w.length <= 2 && OPERAND_FOLLOW_RE.test(text.slice(i + w.length, i + w.length + 6)))) break;
        if (w === 'this' || w === 'self') {
          // only code when used as an object: this.x / self.x
          if (text[i + w.length] !== '.') break;
        }
        st.operands++;
        i += w.length; lastGood = i; expect = 'operator'; prevWord = w;
        continue;
      }
      const om = OPERATOR_RE.exec(text.slice(i, i + 4));
      if (om) {
        const op = om[0];
        if (op === ';') {
          if (lastGood < 0) break;
          st.semicolon = true;
          i++; lastGood = i;
          break;
        }
        if (op === '.' || op === '?.') {
          const nx = text[i + op.length];
          if (!nx || !/[A-Za-z_$]/.test(nx)) break; // sentence end
          if (expect !== 'operator') break;
          st.members++;
          i += op.length; expect = 'operand'; afterMember = true;
          continue;
        }
        if (op === '++' || op === '--') {
          st.strongOps++;
          i += 2;
          if (expect === 'operator') lastGood = i;
          continue;
        }
        if (expect === 'operand') {
          if (UNARY.has(op)) { i += op.length; continue; }
          break;
        }
        if (op === ',' && opts.noComma) break;
        st.ops++;
        if (STRONG_OPS.has(op)) st.strongOps++;
        if (op === '=' || /^[+\-*/%&|^]=$/.test(op)) st.assigns++;
        i += op.length; expect = 'operand'; prevWord = op;
        continue;
      }
      break;
    }
    if (lastGood < 0) return null;
    void prevWord;
    return { end: lastGood, stats: st };
  }

  // ------------------------------------------------------------------
  // Candidate extractors (inline pass)
  // Each pushes { start, end, score, rule } into `out`.
  // ------------------------------------------------------------------

  function wordBoundaryBefore(text, i) {
    if (i === 0) return true;
    const p = text[i - 1];
    return /[\s(\[{“"'`>:,;=]/.test(p) || p === BOUNDARY || p === ' ';
  }

  // 1) Unrendered markdown backticks: `code`
  function extractBackticks(line, out) {
    const re = /(^|[^`])(`{1,2})([^`\n]{1,300}?)\2(?!`)/g;
    let m;
    while ((m = re.exec(line))) {
      const start = m.index + m[1].length;
      const inner = m[3];
      if (!inner.trim()) continue;
      // `quoted dialogue' in old typography / prose inside backticks
      if (/'[\s\-—;:,.!?]|'$|[,.;!?]'/.test(inner) && !/[=(){};]/.test(inner)) continue;
      const ps = proseStats(inner);
      if (ps.words >= 4 && ps.stops / ps.words >= 0.25 && ps.plain / ps.words >= 0.7) continue;
      out.push({ start, end: start + m[2].length * 2 + inner.length, score: 0.95, rule: 'backticks' });
    }
  }

  // 2) Shell / PowerShell / Windows commands
  function isArgLike(tok, prevTok, cmdState) {
    if (!tok) return null;
    if (/^--?[A-Za-z0-9][\w.-]*(=.*)?$/.test(tok)) return 'flag';
    if (/^(\||\|\||&&|>|>>|<|2>&1|2>|&>|&|;|1>)$/.test(tok)) return 'pipe';
    if (/^["']/.test(tok)) return 'quoted';
    if (/^[A-Z0-9_]{2,}$/.test(tok) && /[A-Z]/.test(tok)) return 'caps';
    if (/[\/\\=@~$*{}\[\]%+^#]/.test(tok) || /\w\.\w|^\.{1,2}$|\w:\w|^:/.test(tok) || /\d/.test(tok)) {
      if (/^https?:\/\//.test(tok)) return 'url';
      if (/^\$\d/.test(tok) || /^\*\w+\*$/.test(tok)) return null; // $50, *emphasis*
      if (!/[A-Za-z0-9]/.test(tok) && !/\//.test(tok) && !/^(\.{1,2}|~)$/.test(tok)) return null;
      return 'pathy';
    }
    if (/^[A-Za-z]+[.,;:!?'"-]+[A-Za-z]*$/.test(tok)) return null; // prose with glued punctuation
    if (/^[a-z][a-z0-9_-]*$/.test(tok)) {
      if ((/^[a-z]{5,}ly$/.test(tok) || /^[a-z]+wards?$/.test(tok)) && !(cmdState.subs && cmdState.subs.has(tok))) return null; // adverbs: "manually", "afterwards"
      if (STOPWORDS.has(tok)) {
        if (cmdState.subs && cmdState.argIndex === 0 && cmdState.subs.has(tok)) return 'word';
        if (cmdState.prevKind === 'word' && cmdState.argIndex <= 3 && GENERIC_SUBWORDS.has(tok)) return 'word';
        return null;
      }
      return 'word';
    }
    if (/^[A-Z0-9_]{2,}$/.test(tok) && /[A-Z]/.test(tok)) return 'caps';
    if (cmdState.powershell && /^[A-Z][a-z]+(?:[A-Z][a-z]+)+$/.test(tok)) return 'word';
    if (prevTok && /^-/.test(prevTok) && /^[A-Za-z][\w.-]*$/.test(tok)) return 'word';
    return null;
  }

  const PS_VERBS = 'Get|Set|New|Remove|Add|Invoke|Start|Stop|Test|Import|Export|Install|Uninstall|Write|Read|Select|Where|ForEach|Out|Format|Enable|Disable|Restart|Update|Clear|Copy|Move|Rename|Resolve|Convert|ConvertTo|ConvertFrom|Measure|Sort|Group|Join|Split|Wait|Register|Unregister|Push|Pop|Expand|Compress|Find|Save|Show|Connect|Disconnect|Mount|Dismount|Grant|Revoke|Unblock|Use';
  const PS_CMDLET_RE = new RegExp('^(?:' + PS_VERBS + ')-[A-Z][A-Za-z]+\\b');

  /** Weak commands that are also everyday imperative verbs ("open the file", "start it"). */
  const VERBISH_CMDS = set('open start find make set test watch sort time kill touch head cut source code less more which clear');

  /** Is this a convincing CLI argument for an English-like command? */
  function looksLikePathArg(tok, cmd) {
    if (/^https?:/.test(tok)) return false;
    if (/^\.{1,2}$/.test(tok)) return DOT_CMDS.has(cmd);
    if (/^(~|\.{1,2}\/|\/|[A-Za-z]:\\|\$[A-Za-z_{]|%[A-Za-z_])/.test(tok)) return true;
    // "open config.yaml" in prose is the verb; the file name is still caught as a token
    if (/^[\w.-]*[\w-]\.[a-z0-9]{1,8}$/.test(tok) && CODE_EXT.has(tok.split('.').pop())) return !VERBISH_CMDS.has(cmd);
    if (/[=*:{@]/.test(tok) && /[a-z]/.test(tok)) return true;
    if (/^[\w.-]+\/[\w.\/-]+$/.test(tok)) {
      if (VERBISH_CMDS.has(cmd) && cmd !== 'source') return false; // "open src/App.jsx": the verb, not the command
      const segs = tok.split('/');
      return /[a-z]/.test(tok) && (segs.some((g) => COMMON_DIRS.has(g) || /[._-]/.test(g)) || segs.length >= 3);
    }
    return false;
  }

  function parseCommand(line, i) {
    if (!wordBoundaryBefore(line, i)) return null;
    let start = i;
    let promptBonus = 0;
    // "$ cmd" or "> cmd" prompt immediately before
    const before = line.slice(Math.max(0, i - 2), i);
    if (/^\$ $|^> $|^# $/.test(before) && /^\s*$/.test(line.slice(0, i - 2))) {
      start = i - 2; promptBonus = 0.1;
    }
    const rest = line.slice(i, i + 120);
    let cm;
    let cmd;
    let strength;
    let powershell = false;
    if ((cm = PS_CMDLET_RE.exec(rest))) {
      cmd = cm[0]; strength = 'strong'; powershell = true;
    } else if ((cm = /^\.{1,2}\/[\w.-]+/.exec(rest))) {
      cmd = cm[0]; strength = 'path';
    } else if ((cm = /^[a-z][\w.+-]*/.exec(rest))) {
      cmd = cm[0];
      if (/[.]$/.test(cmd)) cmd = cmd.slice(0, -1);
      if (STRONG_CMDS.has(cmd)) strength = 'strong';
      else if (WEAK_CMDS.has(cmd)) strength = 'weak';
      else return null;
    } else return null;

    const after = line[i + cmd.length];
    if (after && !/[\s;|&]/.test(after) && !isLineEnd(after)) return null;

    let j = i + cmd.length;
    let end = j;
    let args = 0;
    let flags = 0;
    let pipes = 0;
    let firstKind = null;
    let firstTok = null;
    let prevTok = null;
    let expectCmd = false;
    const state = { powershell, subs: SUBCOMMANDS[cmd] || null, argIndex: 0, prevKind: null };
    let words = 0;
    let prevWasFlag = false;
    let afterPositionalValue = false;
    const argKinds = [];
    for (let n = 0; n < 40; n++) {
      const k = skipSpaces(line, j);
      if (k === j && j !== i + cmd.length && n > 0) break;
      if (k >= line.length || isLineEnd(line[k])) break;
      let tokEnd;
      let tok;
      if (line[k] === '"' || line[k] === "'") {
        tokEnd = readString(line, k);
        if (tokEnd < 0) break;
        tok = line.slice(k, tokEnd);
      } else {
        const mm = /^[^\s￼]+/.exec(line.slice(k));
        tok = mm[0];
        tokEnd = k + tok.length;
      }
      // trailing sentence punctuation ends the command
      let stripped = tok;
      let sentenceEnd = false;
      if (!/^["']/.test(tok)) {
        while (stripped.length > 1 && /[.,:!?”’)\]"']$/.test(stripped)) {
          const last = stripped[stripped.length - 1];
          if (last === ')' && (stripped.split('(').length > stripped.split(')').length - 1)) break;
          if (last === ']' && stripped.includes('[')) break;
          if (last === '.' && /\.\.$/.test(stripped)) break;
          stripped = stripped.slice(0, -1);
          sentenceEnd = true;
        }
        if (/^[“‘(]/.test(stripped)) break;
      }
      let kind = expectCmd ? (/^[a-z.\/][\w.+\/-]*$/.test(stripped) || PS_CMDLET_RE.test(stripped) ? 'word' : null)
        : isArgLike(stripped, prevTok, state);
      if (kind === 'word' && !expectCmd && state.argIndex > 0) {
        // "X adds the directory": a plain word followed by an article is a prose verb
        const look = /^\s+([A-Za-z]+)/.exec(line.slice(tokEnd));
        if (look && ARTICLES.has(look[1].toLowerCase()) && !(state.subs && state.subs.has(stripped))) kind = null;
        if (kind && PROSE_VERBS.has(stripped) && !(state.subs && state.subs.has(stripped))) kind = null;
        if (kind && /^[a-z]{4,}ed$/.test(stripped) && !(state.subs && state.subs.has(stripped))) kind = null; // "installed"
        // after a positional path/quoted value, a third-person verb ends the command
        if (kind && afterPositionalValue && /[^s]s$/.test(stripped)) kind = null;
      }
      if (!kind) break;
      argKinds.push(kind);
      afterPositionalValue = (kind === 'pathy' || kind === 'quoted' || kind === 'url') && !prevWasFlag;
      prevWasFlag = kind === 'flag';
      state.prevKind = kind;
      if (kind !== 'pipe') state.argIndex++;
      if (kind === 'word' && !expectCmd) words++;
      if (!firstKind && kind !== 'pipe') { firstKind = kind; firstTok = stripped; }
      if (kind === 'flag') flags++;
      if (kind === 'pipe') { pipes++; expectCmd = true; }
      else { args++; expectCmd = false; }
      end = k + stripped.length;
      prevTok = stripped;
      j = tokEnd;
      if (sentenceEnd) break;
    }
    if (expectCmd) {
      // dangling pipe/&& : drop it
      const m = /\s*(\|\||&&|\||>>|>|;|&)\s*$/.exec(line.slice(start, end));
      if (m) end = end - m[0].length;
    }

    const subs = SUBCOMMANDS[cmd];
    const firstIsSub = !!(subs && firstTok && (subs.has(firstTok) || subs.has('*')));
    const firstStrongArg = firstKind === 'flag' || firstKind === 'pathy' || firstKind === 'quoted' || firstKind === 'url' || firstKind === 'caps';

    let score;
    let noBoost = false;
    if (strength === 'strong') {
      if (args === 0) {
        if (!SELF_CONTAINED_CMDS.has(cmd) && !powershell) return null;
        score = powershell ? 0.8 : 0.4;
      } else {
        score = 0.62;
        if (firstIsSub || firstStrongArg) score += 0.23;
        else if (subs && firstKind === 'word') { score = 0.45; noBoost = true; } // e.g. "npm packages"
        else if (!argKinds.some((k) => k !== 'word')) score = 0.55; // only plain words: "tar spot out"
        else score += 0.06;
        if (powershell) score = Math.max(score, 0.85);
      }
    } else if (strength === 'path') {
      score = 0.8;
    } else {
      if (args === 0) return null;
      // URLs and ALLCAPS words are not enough for English-like commands ("open http://...", "code SAVE20")
      const weakOk = firstIsSub || firstKind === 'flag' || (firstKind === 'quoted' && QUOTE_CMDS.has(cmd)) || (firstKind === 'pathy' && looksLikePathArg(firstTok, cmd));
      if (!weakOk) return null;
      // e.g. "go to", "make sure" are excluded above; "make install" passes
      score = 0.68;
      if (!flags && !argKinds.some((k) => k === 'pathy' || k === 'quoted')) score = 0.55; // "make all", "go build" alone
      if (flags) score += 0.1;
      if (firstKind === 'pathy' && /\./.test(firstTok)) score += 0.05;
    }
    if (args >= 2) score += 0.04;
    if (pipes) score += 0.06;
    score += promptBonus;
    if (end <= i + cmd.length && strength !== 'strong') return null;
    return { start, end: Math.max(end, i + cmd.length), score: Math.min(score, 0.97), rule: 'command:' + cmd, words, noBoost };
  }

  function extractCommands(line, out) {
    const re = /(?:^|[\s(\[“"'`>:;]|\$ )((?:sudo\s+)?)([a-z][\w.+-]*|\.{1,2}\/[\w.-]+|[A-Z][a-z]+-[A-Z][A-Za-z]+)/g;
    let m;
    while ((m = re.exec(line))) {
      const sudoLen = m[1].length;
      const cmdStart = m.index + m[0].length - m[2].length;
      const res = parseCommand(line, cmdStart);
      if (res) {
        if (sudoLen) { res.start = cmdStart - sudoLen; res.score = Math.min(0.97, res.score + 0.1); }
        out.push(res);
        re.lastIndex = Math.max(re.lastIndex, res.end);
      } else {
        re.lastIndex = cmdStart + 1;
      }
    }
  }

  // 3) Statements led by language keywords
  function pushScan(line, from, out, base, rule, opts) {
    const r = scanExpr(line, from, opts);
    if (!r) return null;
    const cand = { start: opts && opts.start != null ? opts.start : from, end: r.end, score: base, rule, stats: r.stats };
    out.push(cand);
    return cand;
  }

  function extractStatements(line, out) {
    let m;
    const re = (src, flags) => new RegExp(src, flags || 'g');

    // JS/TS declarations: const x = ..., let {a} = ...
    const decl = re('(?:^|[^\\w$.])((?:export\\s+)?(?:const|let|var)\\s+(?:[A-Za-z_$][\\w$]*|\\{[^}\\n]*\\}|\\[[^\\]\\n]*\\])\\s*(?::\\s*[\\w<>\\[\\]|., ]+?)?\\s*=(?!=))');
    while ((m = decl.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      const r = scanExpr(line, s + m[1].length);
      const end = r ? r.end : -1;
      if (end > 0) out.push({ start: s, end, score: 0.95, rule: 'declaration' });
    }

    // Typed declarations: int count = 0;  String name = "x";
    const typed = re('(?:^|[^\\w$.])((?:final\\s+|static\\s+)*(?:int|long|float|double|char|bool|boolean|byte|short|auto|string|String|var|val|unsigned|size_t|u?int\\d+_t)(?:\\[\\])?\\s+[A-Za-z_]\\w*\\s*=(?!=))');
    while ((m = typed.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      const r = scanExpr(line, s + m[1].length);
      if (r) out.push({ start: s, end: r.end, score: r.stats.semicolon ? 0.92 : 0.72, rule: 'typed-declaration' });
    }

    // function name(...) { ... }
    const fn = re('(?:^|[^\\w$.])((?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s*\\*?\\s*[A-Za-z_$]?[\\w$]*\\s*\\()');
    while ((m = fn.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      const g = readGroup(line, s + m[1].length - 1);
      if (g < 0) continue;
      let end = g;
      const k = skipSpaces(line, g);
      if (line[k] === '{') { const g2 = readGroup(line, k); if (g2 > 0) end = g2; }
      out.push({ start: s, end, score: 0.92, rule: 'function' });
    }

    // def name(...):   func name(   fn name(
    const def = re('(?:^|[^\\w$.])((?:async\\s+)?def\\s+[A-Za-z_]\\w*\\s*\\(|func\\s+(?:\\([^)]*\\)\\s*)?[A-Za-z_]\\w*\\s*\\(|fn\\s+[a-z_]\\w*\\s*[<(])');
    while ((m = def.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      let p = s + m[1].length - 1;
      if (line[p] === '<') { const gg = readGroup(line, p); if (gg < 0) continue; p = skipSpaces(line, gg); if (line[p] !== '(') continue; }
      const g = readGroup(line, p);
      if (g < 0) continue;
      let end = g;
      const tail = /^\s*(?:->\s*[\w\[\], .]+?)?\s*:/.exec(line.slice(g));
      if (tail) end = g + tail[0].length;
      const k = skipSpaces(line, end);
      if (line[k] === '{') { const g2 = readGroup(line, k); if (g2 > 0) end = g2; }
      out.push({ start: s, end, score: 0.9, rule: 'def' });
    }

    // class Name { / class Name(Base): / class Foo extends Bar
    const cls = re('(?:^|[^\\w$.])(class\\s+[A-Z][\\w$]*)(\\s*(?:\\(|\\{|:|extends\\b|implements\\b|<))');
    while ((m = cls.exec(line))) {
      const s = m.index + m[0].length - m[1].length - m[2].length;
      let end = s + m[1].length;
      const rest = line.slice(end);
      const ext = /^\s*(?:extends|implements)\s+[\w.<>, ]+?(?=\s*\{|\s*$)/.exec(rest);
      if (ext) end += ext[0].length;
      let k = skipSpaces(line, end);
      if (line[k] === '(' || line[k] === '<') { const g = readGroup(line, k); if (g > 0) { end = g; k = skipSpaces(line, g); } }
      if (line[k] === ':') end = k + 1;
      else if (line[k] === '{') { const g = readGroup(line, k); end = g > 0 ? g : k + 1; }
      else if (!ext && end === s + m[1].length) continue;
      out.push({ start: s, end, score: 0.88, rule: 'class' });
    }

    // Java/C#: public static void main(String[] args) { ... }
    const jmeth = re('(?:^|[^\\w$.])((?:public|private|protected|internal)\\s+(?:static\\s+|final\\s+|abstract\\s+|override\\s+|async\\s+|virtual\\s+)*[\\w<>\\[\\],]+\\s+[A-Za-z_]\\w*\\s*\\()');
    while ((m = jmeth.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      const g = readGroup(line, s + m[1].length - 1);
      if (g < 0) continue;
      let end = g;
      const k = skipSpaces(line, g);
      if (line[k] === '{') { const g2 = readGroup(line, k); end = g2 > 0 ? g2 : k + 1; }
      else if (line[k] === ';') end = k + 1;
      out.push({ start: s, end, score: 0.9, rule: 'method' });
    }

    // if (...) { ... }  for (...)  while (...)  switch (...)  catch (...)
    const ctrl = re('(?:^|[^\\w$.])((?:if|for|while|switch|catch|foreach|elseif)\\s*\\()');
    while ((m = ctrl.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      const p = s + m[1].length - 1;
      const g = readGroup(line, p);
      if (g < 0) continue;
      const inner = line.slice(p + 1, g - 1);
      const innerCode = /[=<>!&|.;+\-*\/%]|\b(in|of|let|const|var|int)\b|\w\(/.test(inner) && !/\b(the|you|your|which|that)\b/.test(inner);
      if (!innerCode) continue;
      let end = g;
      let score = 0.78;
      const k = skipSpaces(line, g);
      if (line[k] === '{') { const g2 = readGroup(line, k); if (g2 > 0) { end = g2; score = 0.93; } }
      else if (line[k] === ':') { end = k + 1; score = 0.85; }
      else {
        const r = scanExpr(line, k, { maxLen: 200 });
        if (r && r.stats.semicolon) { end = r.end; score = 0.9; }
      }
      out.push({ start: s, end, score, rule: 'control' });
    }

    // return x;
    const ret = re('(?:^|[^\\w$.])(return\\s+)');
    while ((m = ret.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      const r = scanExpr(line, s + m[1].length);
      if (!r || !r.stats.semicolon) continue;
      const expr = line.slice(s + m[1].length, r.end - 1).trim();
      if (/^[A-Z][a-z]+$/.test(expr) || STOPWORDS.has(expr.toLowerCase())) continue;
      out.push({ start: s, end: r.end, score: 0.85, rule: 'return' });
    }

    // imports
    const jsImport = re('(?:^|[^\\w$.])(import\\s+(?:type\\s+)?(?:\\*\\s+as\\s+[\\w$]+|\\{[^}\\n]*\\}|[A-Za-z_$][\\w$]*(?:\\s*,\\s*\\{[^}\\n]*\\})?)\\s+from\\s+([\'"])[^\'"\\n]+\\2;?)');
    while ((m = jsImport.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      out.push({ start: s, end: s + m[1].length, score: 0.96, rule: 'import-js' });
    }
    const sideImport = re('(?:^|[^\\w$.])(import\\s+([\'"])[^\'"\\n]+\\2;?)');
    while ((m = sideImport.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      out.push({ start: s, end: s + m[1].length, score: 0.9, rule: 'import-side' });
    }
    const javaImport = re('(?:^|[^\\w$.])(import\\s+(?:static\\s+)?[a-z][\\w]*(?:\\.[\\w*]+)+;)');
    while ((m = javaImport.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      out.push({ start: s, end: s + m[1].length, score: 0.92, rule: 'import-java' });
    }
    const fromImport = re('(?:^|[^\\w$.])(from\\s+(\\.*[A-Za-z_][\\w.]*)\\s+import\\s+(?:\\*|\\(?[A-Za-z_]\\w*(?:\\s+as\\s+\\w+)?(?:\\s*,\\s*[A-Za-z_]\\w*(?:\\s+as\\s+\\w+)?)*\\)?))');
    while ((m = fromImport.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      let text = m[1];
      // trim trailing English words captured by the name list ("import Flask and")
      const names = text.replace(/^from\s+\S+\s+import\s+/, '');
      const trimmed = names.split(/\s*,\s*/).filter(Boolean);
      const bad = trimmed.findIndex((n) => STOPWORDS.has(n.split(/\s+/)[0].toLowerCase()));
      if (bad === 0) continue;
      if (bad > 0) text = text.slice(0, text.length - names.length) + trimmed.slice(0, bad).join(', ');
      const mod = m[2];
      const score = KNOWN_MODULES.has(mod.split('.')[0]) || /[._]/.test(mod) ? 0.92 : 0.82;
      out.push({ start: s, end: s + text.length, score, rule: 'import-from' });
    }
    const pyImport = re('(?:^|[^\\w$.])(import\\s+([A-Za-z_][\\w.]*)(\\s+as\\s+[A-Za-z_]\\w*)?((?:\\s*,\\s*[A-Za-z_][\\w.]*)*))');
    while ((m = pyImport.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      let mod = m[2];
      let len = m[1].length;
      if (/\.$/.test(mod)) { mod = mod.slice(0, -1); len = 'import '.length + (m[1].indexOf(m[2]) - 7) + mod.length; len = m[1].indexOf(m[2]) + mod.length; }
      if (STOPWORDS.has(mod.toLowerCase())) continue;
      if (line[s + len] === '{' || /^\s+from\b/.test(line.slice(s + len))) continue; // handled by JS rule
      let score;
      if (m[3] && !(m[4] || '').length) score = 0.9;
      else if (KNOWN_MODULES.has(mod.split('.')[0])) score = 0.82;
      else if (/[._]/.test(mod) && !TLDS.has(mod.split('.').pop())) score = 0.76;
      else if (/^[A-Z]/.test(mod)) score = 0.35;
      else score = 0.48;
      // "import goods from China": the next word is ordinary prose
      const next = /^\s+([A-Za-z]+)/.exec(line.slice(s + len));
      if (next && !STOPWORDS.has(next[1].toLowerCase()) && !m[3]) score -= 0.1;
      if (m[4] && m[4].length && !m[3]) score += 0.05;
      out.push({ start: s, end: s + len, score, rule: 'import-py' });
    }
    // Rust use, C# using, namespaces, packages
    const misc = [
      [/(?:^|[^\w$.])(use\s+[a-z_][\w]*::[\w:{}, *]+;?)/g, 0.86, 'use'],
      [/(?:^|[^\w$.])(using\s+(?:static\s+)?[A-Z][\w.]*\s*;)/g, 0.88, 'using'],
      [/(?:^|[^\w$.])(namespace\s+[\w.\\]+\s*[;{])/g, 0.82, 'namespace'],
      [/(?:^|[^\w$.])(package\s+[a-z][\w]*(?:\.[\w]+)+\s*;?)/g, 0.82, 'package'],
      [/(?:^|[^\w$.])(package\s+main\b)/g, 0.75, 'package'],
      [/(#include\s*[<"][\w./+-]+[>"])/g, 0.96, 'include'],
      [/(#define\s+[A-Za-z_]\w*(?:\([^)]*\))?(?:\s+[^\s].*)?)$/g, 0.85, 'define'],
      [/(#!\/[\w/.-]+(?:\s+[\w.-]+)?)/g, 0.94, 'shebang'],
      [/(<\?(?:php|=)[^\n]*?\?>)/g, 0.96, 'php'],
      [/(<\?php\b[^\n]*)/g, 0.9, 'php'],
      [/(?:^|[^\w$.])(puts\s+["'][^"'\n]*["'])/g, 0.82, 'ruby-puts'],
      [/(?:^|[^\w$.])(@[A-Za-z_][\w.]*\([^)\n]*\))/g, 0.82, 'decorator'],
      [/(?:^|[^\w$.])(lambda\s+[\w, ]*:\s*[^\s,.;][^,;\n]{0,60})/g, 0.78, 'lambda'],
      [/(?:^|[^\w$.])(export\s+default\s+[A-Za-z_$][\w$]*;?)/g, 0.9, 'export'],
      [/(?:^|[^\w$.])(module\.exports\s*=)/g, 0.85, 'exports'],
      [/(?:^|[^\w$.])((?:interface|type|enum|struct|trait|impl)\s+[A-Z]\w*(?:<[^>\n]*>)?\s*(?:=|\{|extends\b))/g, 0.8, 'type-decl']
    ];
    for (const [rx, score, rule] of misc) {
      rx.lastIndex = 0;
      while ((m = rx.exec(line))) {
        const s = m.index + m[0].length - m[1].length;
        let end = s + m[1].length;
        if (rule === 'type-decl' || rule === 'exports') {
          const k = skipSpaces(line, end);
          const r = /[{]/.test(line[end - 1]) ? { end: readGroup(line, end - 1) } : scanExpr(line, k);
          if (r && r.end > end) end = r.end;
        }
        if (rule === 'lambda') { const t = /[\s.,;:!?]+$/.exec(line.slice(s, end)); if (t) end -= t[0].length; }
        out.push({ start: s, end, score, rule });
      }
    }

    // arrow functions: (a, b) => a + b   x => x * 2
    const arrow = /(?:^|[^\w$.])(\([\w$\s,{}=:.'"[\]]*\)|[A-Za-z_$][\w$]*)\s*=>/g;
    while ((m = arrow.exec(line))) {
      const s = m.index + m[0].length - m[0].replace(/^[^\w$(]/, '').length;
      const r = scanExpr(line, s);
      if (r && r.end > s + m[1].length + 2) out.push({ start: s, end: r.end, score: 0.88, rule: 'arrow' });
    }
  }

  // 4) SQL
  const SQL_KW = set(`select from where and or not in as on join left right inner outer full cross group by
    order having limit offset values set into like between is null distinct asc desc union all case when then
    else end count sum avg min max exists primary key references default unique table index view`);
  function extractSQL(line, out) {
    const re = /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+(?:TABLE|DATABASE|INDEX|VIEW|UNIQUE\s+INDEX|SCHEMA)|DROP\s+(?:TABLE|DATABASE|INDEX|VIEW)|ALTER\s+TABLE|TRUNCATE\s+TABLE)\b/g;
    let m;
    while ((m = re.exec(line))) {
      const s = m.index;
      let j = s + m[0].length;
      let end = j;
      let hasStructure = false;
      const head = m[1].split(/\s+/)[0];
      for (let n = 0; n < 80; n++) {
        const k = skipSpaces(line, j);
        if (k >= line.length || isLineEnd(line[k])) break;
        const c = line[k];
        if (c === ';') { end = k + 1; hasStructure = hasStructure || head !== 'SELECT'; break; }
        if (c === "'" || c === '"' || c === '`') { const e = readString(line, k); if (e < 0) break; j = end = e; continue; }
        if (c === '(') { const e = readGroup(line, k); if (e < 0) break; j = end = e; if (head === 'INSERT' || head === 'CREATE') hasStructure = true; continue; }
        const w = /^[A-Za-z_][\w.]*/.exec(line.slice(k));
        if (w) {
          let word = w[0];
          if (/\.$/.test(word)) word = word.slice(0, -1);
          const lw = word.toLowerCase();
          if (/^(FROM|SET|VALUES|WHERE|INTO|TABLE|JOIN)$/i.test(word) && word === word.toUpperCase()) hasStructure = true;
          if (/^from$/i.test(word) && head === 'SELECT') hasStructure = true;
          if (STOPWORDS.has(lw) && !SQL_KW.has(lw)) break;
          if (/^[A-Z][a-z]+$/.test(word) && !SQL_KW.has(lw)) break;
          j = end = k + word.length;
          if (word.length < w[0].length) break; // sentence period
          continue;
        }
        const num = /^\d+(\.\d+)?/.exec(line.slice(k));
        if (num) { j = end = k + num[0].length; continue; }
        const op = /^(<>|!=|<=|>=|::|\|\||[*=<>,+\-\/%.])/.exec(line.slice(k));
        if (op) {
          if (op[0] === '.' && !/[\w*]/.test(line[k + 1] || '')) break;
          j = k + op[0].length;
          if (op[0] === '*' || op[0] === '=') end = j;
          continue;
        }
        break;
      }
      if (head === 'SELECT' && /^SELECT\s+\d+\s*;?$/.test(line.slice(s, end))) hasStructure = true;
      out.push({ start: s, end, score: hasStructure ? 0.92 : 0.45, rule: 'sql' });
      re.lastIndex = Math.max(re.lastIndex, end);
    }
    // lowercase sql needs extra structure
    const low = /\b(select\s+(?:\*|[\w.]+(?:\s*,\s*[\w.]+)+)\s+from\s+[\w.]+(?:\s+where\s+[\w.]+\s*(?:=|<|>|like|in)\s*(?:'[^']*'|\d+|\w+))?\s*;?)/g;
    while ((m = low.exec(line))) {
      out.push({ start: m.index, end: m.index + m[1].length, score: 0.78, rule: 'sql-lower' });
    }
  }

  // 5) Function calls and member chains: console.log("x"), print(), obj.a.b()
  function extractCalls(line, out) {
    const re = /(?:^|[^\w$.#@\\])((?:new\s+|await\s+)?(@?[A-Za-z_$][\w$]*(?:(?:\.|::|->|\?\.)[A-Za-z_$][\w$]*)*)\()/g;
    let m;
    while ((m = re.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      const name = m[2];
      const p = s + m[1].length - 1;
      const g = readGroup(line, p);
      if (g < 0) continue;
      const args = line.slice(p + 1, g - 1).trim();
      if (/^(s|es|ies|ed|ing|en|er|or|a|an|ly|th|st|nd|rd)$/i.test(args)) continue;
      const argWords = args.split(/\s+/).filter((w) => /^[A-Za-z']+[.,]?$/.test(w));
      const argStops = argWords.filter((w) => STOPWORDS.has(w.replace(/[.,]$/, '').toLowerCase())).length;
      const argsHaveCodeSyntax = /["'`=:{}\[\]]|=>|\w\(|^\d|,\s*\w/.test(args);
      if (argWords.length >= 3 && argStops >= 2 && !argsHaveCodeSyntax) continue;

      const member = /(\.|::|->|\?\.)/.test(name);
      const base = name.split(/\.|::|->|\?\./)[0].replace(/^@/, '');
      let score;
      if (name.startsWith('@')) score = 0.75;
      else if (member) score = 0.72;
      else if (/[_$]/.test(name) || /[a-z][A-Z]/.test(name)) score = 0.7;
      else if (/^[a-z]/.test(name)) score = 0.48;
      else if (/^[A-Z][a-z]/.test(name)) score = 0.42;
      else score = 0.35;
      if (member && /^[A-Z][a-z]+$/.test(base) && !/^(Math|Object|Array|JSON|String|Number|Promise|System|Console|React|Date|Integer|Arrays|Collections|Optional|Path|Files)$/.test(base)) score -= 0.08;
      if (TLDS.has((name.split('.').pop() || '').toLowerCase()) && member) score -= 0.15;
      if (args === '') score += 0.25;
      else if (/^["'`]/.test(args) || /["'`]$/.test(args)) score += 0.25;
      else if (argsHaveCodeSyntax) score += 0.15;
      else if (/^[\w$.]+$/.test(args) && !STOPWORDS.has(args.toLowerCase())) score += 0.1;
      else if (/^\d[\d.,\s]*$/.test(args)) score += 0.15;
      if (BUILTIN_CALLS.has(base) || BUILTIN_CALLS.has(name.split('.').pop())) score += 0.2;
      if (/^(new|await)\s/.test(m[1])) score += 0.1;

      // chain: .then(...).catch(...)  ["x"]  ;
      let end = g;
      for (let n = 0; n < 10; n++) {
        const ch = /^(?:\.|\?\.)[A-Za-z_$][\w$]*/.exec(line.slice(end));
        if (ch) {
          const after = end + ch[0].length;
          if (line[after] === '(') { const g2 = readGroup(line, after); if (g2 < 0) break; end = g2; score += 0.05; continue; }
          end = after; continue;
        }
        if (line[end] === '[') { const g2 = readGroup(line, end); if (g2 < 0) break; end = g2; continue; }
        break;
      }
      if (line[end] === ';') { end++; score += 0.1; }
      out.push({ start: s, end, score: Math.min(score, 0.97), rule: 'call' });
    }
  }

  // 6) Assignments and operator expressions: user.name = "x"; a === b; i += 1
  function extractAssignments(line, out) {
    const re = /(?:^|[^\w$.\])'"])([A-Za-z_$][\w$]*(?:(?:\.|->)[A-Za-z_$][\w$]*|\[[^\]\s]{1,30}\])*)\s*(===|!==|==|!=|\+=|-=|\*=|\/=|%=|\?\?=|\|\|=|&&=|<<=|>>=|=(?![=>])|&&|\|\||\?\?|<=|>=)\s*/g;
    let m;
    while ((m = re.exec(line))) {
      const s = m.index + m[0].length - m[0].replace(/^[^\w$]/, '').length;
      const lhs = m[1];
      const op = m[2];
      if (STOPWORDS.has(lhs.toLowerCase()) && !(lhs.length <= 2 && op !== '=')) continue;
      if (/^(\?\?|\|\||&&|<=|>=)$/.test(op) && !/\s$/.test(line.slice(0, line.indexOf(op, s)))) continue; // "Hello?? Preemie"
      if (/<[A-Za-z][\w:-]*(?:\s+[^<>]*)?$/.test(line.slice(Math.max(0, s - 200), s))) continue; // attribute inside an HTML tag
      const r = scanExpr(line, s);
      if (!r || r.end <= s + m[0].trimEnd().length - (m[0].length - m[0].replace(/^[^\w$]/, '').length)) continue;
      const st = r.stats;
      if (st.operands < 2) continue;
      const lhsCodey = /[.\[_$]|->/.test(lhs) || /[a-z][A-Z]/.test(lhs);
      let score;
      if (STRONG_OPS.has(op) || /^[+\-*\/%&|^?<>]=?=?$/.test(op) && op !== '=' && op !== '<=' && op !== '>=') score = 0.74;
      else if (op === '<=' || op === '>=') score = 0.5;
      else score = lhsCodey ? 0.68 : 0.5;
      if (st.semicolon) score += 0.2;
      if (st.strings || st.groups || st.calls || st.strongOps) score += 0.1;
      if (st.members > (lhs.split('.').length - 1)) score += 0.05;
      if (/^[A-Z][a-z]+$/.test(lhs) && op === '=') score -= 0.1; // "Total = 5" prose/math
      if (/^[A-Z][a-z]+$/.test(lhs) && /^\s*[A-Z][a-z]+\b/.test(line.slice(s + m[0].length - (m.index + m[0].length - s - m[1].length) ))) score -= 0.3;
      // optional type prefix: String name = ...
      let start = s;
      const pre = /(?:^|[^\w$.])((?:const|let|var|val|final|static|int|long|float|double|char|bool|boolean|string|String|auto|byte|short|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+|[A-Z][\w$]*<[^>]*>|[A-Z][\w$]*\[\])\s+)$/.exec(line.slice(0, s));
      if (pre && op === '=') {
        start = s - pre[1].length;
        score += /^[A-Z]/.test(pre[1]) && !/^String/.test(pre[1]) ? 0.1 : 0.2;
      }
      out.push({ start, end: r.end, score: Math.min(score, 0.96), rule: 'assignment' });
    }
    // std::cout << "x";   a->b->c   Foo::bar
    const scoped = /(?:^|[^\w$.])([A-Za-z_][\w]*(?:::|->)[A-Za-z_~][\w]*)/g;
    while ((m = scoped.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      if (m[1].includes('->') && !m[1].includes('::')) {
        // "Tools->Options" is a menu path; ptr->field is code
        const full = /^[\w~]+(?:->[\w~]+)*/.exec(line.slice(s))[0];
        const segs = full.split('->');
        const codey = segs.some((g) => /_|[a-z][A-Z]/.test(g)) || line[s + full.length] === '(' || (segs.every((g) => /^[a-z]\w*$/.test(g)) && segs[0].length <= 4 && !STOPWORDS.has(segs[0]));
        if (!codey) continue;
      }
      const r = scanExpr(line, s);
      const end = r ? r.end : s + m[1].length;
      out.push({ start: s, end, score: r && (r.stats.semicolon || r.stats.strongOps > 1 || r.stats.ops > 1) ? 0.88 : 0.75, rule: 'scoped' });
    }
  }

  // 7) HTML / XML tags
  function extractTags(line, out) {
    const re = /<\/?([A-Za-z][\w:-]*)((?:\s+[\w:@.#-]+(?:\s*=\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s>"']+))?)*)\s*\/?>/g;
    let m;
    while ((m = re.exec(line))) {
      const tag = m[1].toLowerCase();
      const hasAttrs = /=/.test(m[2]);
      let score;
      if (HTML_TAGS.has(tag)) score = 0.86;
      else if (hasAttrs) score = 0.82;
      else if (/[-:]/.test(tag)) score = 0.7;
      else score = 0.48;
      let end = m.index + m[0].length;
      // <b>text</b> -> include short inner text and the closing tag
      if (!m[0].startsWith('</') && !m[0].endsWith('/>')) {
        const close = new RegExp('^[^<>\\n]{0,80}</' + m[1].replace(/[.*+?^${}()|[\]\\-]/g, '\\$&') + '\\s*>').exec(line.slice(end));
        if (close) { end += close[0].length; score = Math.max(score, 0.8); }
      }
      out.push({ start: m.index, end, score, rule: 'tag' });
    }
    const comment = /<!--[^\n]*?-->/g;
    while ((m = comment.exec(line))) out.push({ start: m.index, end: m.index + m[0].length, score: 0.85, rule: 'html-comment' });
  }

  // 8) Inline JSON / object / array literals
  function extractLiterals(line, out) {
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c !== '{' && c !== '[') continue;
      if (i > 0 && /[\w$)\]]/.test(line[i - 1])) continue; // part of a call/index, handled elsewhere
      const g = readGroup(line, i);
      if (g < 0) continue;
      const inner = line.slice(i + 1, g - 1);
      let score = 0;
      if (c === '{') {
        if (/"[^"]+"\s*:/.test(inner)) score = 0.88;
        else if (/^\s*[A-Za-z_$][\w$]*\s*:\s*\S/.test(inner) && /[:,]/.test(inner) && !/\b(the|you|and)\b/.test(inner)) score = 0.7;
        else if (/^\s*$/.test(inner)) score = 0.4;
        else if (/^\s*\.\.\.\w/.test(inner)) score = 0.75;
      } else {
        if (/^\s*(?:"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?|true|false|null)(?:\s*,\s*(?:"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?|true|false|null))+\s*$/.test(inner)) {
          score = /["']/.test(inner) ? 0.75 : 0.5;
        } else if (/^\s*\{/.test(inner) && /"\w+"\s*:/.test(inner)) score = 0.85;
      }
      if (score) {
        let end = g;
        if (line[end] === ';') end++;
        out.push({ start: i, end, score, rule: 'literal' });
        i = g - 1;
      }
    }
  }

  // 9) Single code-shaped tokens
  function classifyToken(tok) {
    if (tok.length < 2 || tok.length > 120) return 0;
    if (/^_.*_\.?$/.test(tok) && !/^__\w+__$/.test(tok)) return 0; // _emphasis_ / _Mrs._
    if (/^https?:\/\//i.test(tok) || /^www\./i.test(tok)) return 0;
    if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(tok)) return 0; // email
    if (/^__[A-Za-z]\w*__$/.test(tok)) return 0.85;
    if (/^\$\{[A-Za-z_]\w*\}$/.test(tok)) return 0.82;
    if (/^\$[A-Za-z_][A-Za-z0-9_]*$/.test(tok)) return /[A-Z_]/.test(tok.slice(1)) && tok.slice(1) === tok.slice(1).toUpperCase() ? 0.78 : 0.62;
    if (/^\$env:[A-Za-z_]\w*$/i.test(tok)) return 0.85;
    if (/^%[A-Za-z_][A-Za-z0-9_]*%(?:[\\/][\w.\\/-]*)?$/.test(tok)) return 0.8;
    if (/^--[a-z][\w-]*(=\S+)?$/.test(tok)) {
      if (/[-=]/.test(tok.slice(2)) || KNOWN_FLAGS.has(tok.slice(2))) return 0.76;
      return STOPWORDS.has(tok.slice(2)) ? 0 : 0.55; // "--well" in dialogue
    }
    if (/^[A-Z][A-Z0-9_]*=\S+$/.test(tok)) return 0.78;            // PORT=4000
    if (/^[a-z][a-z0-9_.-]*=[\w"'\/.:-]+$/.test(tok)) return 0.55;  // key=value
    if (/^:[a-z]{1,4}!?$/.test(tok)) return 0.5;                   // :wq
    if (/^-[a-zA-Z]{1,3}$/.test(tok)) return 0.5;
    if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(tok)) return 0.76;
    if (/^_?[a-z][a-z0-9]*(?:_[a-z0-9]+)+_?$/.test(tok)) return 0.7;
    if (/^_[A-Za-z]+_$/.test(tok) || /^\*[A-Za-z]+\*$/.test(tok)) return 0; // _emphasis_
    if (/^_[a-z]\w{2,}$/.test(tok) && !/_$/.test(tok) && !STOPWORDS.has(tok.slice(1))) return 0.55;
    if (/^[a-z]{2,}[a-z0-9]*(?:[A-Z][a-z0-9]+)+$/.test(tok)) return 0.66;
    if (/^[A-Za-z_]\w*(?:::[A-Za-z_~]\w*)+$/.test(tok)) return 0.75;
    if (/^[a-z_]\w*\+\+$/.test(tok) || /^\+\+[A-Za-z_]\w*$/.test(tok)) return 0.7;
    if (/^\/(?:[^\s\/]|\\\/)+\/[gimsuy]*$/.test(tok)) {
      const metas = (tok.match(/[\^$\\\[\]()+*?{}|]/g) || []).length;
      if (metas >= 2) return 0.68;
    }
    if (/\\[dwsbDWSBnt]/.test(tok) && /[\\\[\]+*?{}]/.test(tok) && !/^[A-Za-z]:\\/.test(tok)) return 0.62;
    if (/^&[a-z]+;$/.test(tok) || /^&#\d+;$/.test(tok)) return 0.6;
    if (/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?$/.test(tok) && /\d/.test(tok)) return 0.5;
    // Windows paths
    if (/^[A-Za-z]:\\(?:[\w .$-]+\\?)*$/.test(tok)) return 0.74;
    // Unix-ish paths
    if (/^(?:~|\.{1,2})?\/[\w.@~+-]+(?:\/[\w.@~+-]*)+$/.test(tok) || /^(?:~|\.{1,2})\/[\w.@~+-]+$/.test(tok)) {
      if (/^\/(r|u|user)\/\w+\/?$/.test(tok)) return 0;
      return 0.72;
    }
    if (/^\/(?:usr|etc|var|bin|opt|tmp|home|dev|proc|sys|lib|srv)(?:\/|$)/.test(tok)) return 0.72;
    // relative paths: src/components/App.jsx, database/migrations
    if (/^[a-z_][\w.-]*(?:\/[\w.-]+)+\/?$/.test(tok)) {
      const segs = tok.replace(/\/$/, '').split('/');
      const hasExt = CODE_EXT.has((segs[segs.length - 1].split('.').pop() || '').toLowerCase()) && segs[segs.length - 1].includes('.');
      if (hasExt || segs.length >= 3 || segs.some((g) => COMMON_DIRS.has(g)) || segs.some((g) => /[_-]/.test(g))) {
        if (segs.every((g) => g.length >= 2)) return 0.68;
      }
      return 0;
    }
    // dotfiles
    if (/^\.[a-z][\w.-]*$/.test(tok) && tok.length > 2) {
      return CODE_EXT.has(tok.slice(1).split('.').pop()) || /^\.(env|gitignore|bashrc|zshrc|profile|npmrc|nvmrc|editorconfig|prettierrc|eslintrc|babelrc|dockerignore|htaccess|vimrc|ssh|config|github|vscode)\b/.test(tok) ? 0.72 : 0.4;
    }
    // filenames and dotted member paths
    if (/^[A-Za-z_$][\w$-]*(?:\.[A-Za-z_$][\w$-]*)+$/.test(tok)) {
      const parts = tok.split('.');
      const last = parts[parts.length - 1];
      const lower = tok.toLowerCase();
      if (NAME_LIKE_FILES.has(lower)) return 0;
      if (CODE_EXT.has(last.toLowerCase()) && parts.length >= 2 && (last === last.toLowerCase() || last.length >= 3) && !(parts[0].length === 1 && /[A-Z]/.test(parts[0]))) {
        if (/^[A-Z][a-z]+$/.test(parts[0]) && last.toLowerCase() === 'js') return 0; // "Node.js"
        if (/^(txt|log|csv|md)$/i.test(last) && !/^[A-Z0-9_.-]+$/.test(parts[0]) && /^[A-Z][a-z]/.test(parts[0])) return 0.5;
        return 0.78; // any code file: popup.js scores the same as popup.html
      }
      if (TLDS.has(last.toLowerCase())) return 0;
      if (parts.some((p) => p.length === 0)) return 0;
      if (parts[0].length < 2 && !/^[$_]/.test(parts[0])) return 0;
      if (/^[A-Z][a-z]+$/.test(parts[1] || '') && /^[a-z]+$/.test(parts[0])) return 0; // "end.Then" typo
      const codey = parts.some((p) => /[_$]/.test(p) || /[a-z][A-Z]/.test(p) || /^[A-Z0-9_]{2,}$/.test(p));
      if (/^[a-z]/.test(parts[0]) || /^[$_]/.test(parts[0])) return codey ? 0.74 : parts.length >= 3 ? 0.66 : 0.55;
      if (/^[A-Z]/.test(parts[0]) && codey) return 0.62;
      return 0;
    }
    return 0;
  }

  function extractTokens(line, out) {
    const re = /[^\s￼]+/g;
    let m;
    while ((m = re.exec(line))) {
      let tok = m[0];
      let s = m.index;
      // strip surrounding punctuation
      const lead = /^[(\["'“‘«]+/.exec(tok);
      if (lead) { s += lead[0].length; tok = tok.slice(lead[0].length); }
      if (lead && /^--/.test(tok)) continue; // '--well in.' dialogue dash
      let changed = true;
      while (changed && tok.length > 1) {
        changed = false;
        const t = /[.,;:!?)\]"'”’»]$/.exec(tok);
        if (t) {
          const ch = t[0];
          if (ch === ')' && tok.includes('(')) break;
          if (ch === ']' && tok.includes('[')) break;
          tok = tok.slice(0, -1);
          changed = true;
        }
      }
      if (/\($/.test(tok)) continue;
      let score = classifyToken(tok);
      if (BARE_KEYWORDS.has(tok)) {
        // "the async keyword", "between let and var": needs language context
        const others = new Set(line.match(/\b(let|var|const|async|await|yield|void|null|typeof|lambda|def|elif|nullptr|struct|enum|instanceof)\b/g) || []).size;
        if (others >= 2 || /\b(keywords?|declarations?|statements?|operators?)\b/i.test(line)) score = 0.52;
      }
      if (score > 0) out.push({ start: s, end: s + tok.length, score, rule: 'token' });
    }
  }

  // 10) CSS declarations inline: display: flex;  .btn { color: red; }
  function extractCSS(line, out) {
    let m;
    const decl = /(?:^|[\s{;])([a-z-]{3,30}\s*:\s*[^;:{}\n]{1,60};)/g;
    while ((m = decl.exec(line))) {
      const prop = m[1].split(':')[0].trim();
      if (!CSS_PROPS.has(prop) && !/^--[\w-]+$/.test(prop) && !/^-(webkit|moz)-/.test(prop)) continue;
      const s = m.index + m[0].length - m[1].length;
      out.push({ start: s, end: s + m[1].length, score: 0.8, rule: 'css' });
    }
    const rule = /(?:^|\s)([.#]?[A-Za-z][\w-]*(?:[\s>+~,]{1,3}[.#:]?[\w-]+|[.#:][\w-]+){0,6}\s*\{\s*[a-z-]+\s*:[^{}\n]*\})/g;
    while ((m = rule.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      out.push({ start: s, end: s + m[1].length, score: 0.86, rule: 'css-rule' });
    }
  }

  // 11) Error names and messages: TypeError: Cannot read properties of undefined
  function extractErrors(line, out) {
    const re = /\b((?:[A-Z][a-z0-9]+)+(?:Error|Exception|Warning)|E[A-Z]{3,}|ERR_[A-Z_]+)\b(:\s*)?/g;
    let m;
    while ((m = re.exec(line))) {
      const name = m[1];
      if (/^(Error|Exception|Warning)$/.test(name)) continue;
      let end = m.index + name.length;
      let score = /Error$|Exception$|^ERR_/.test(name) ? 0.72 : 0.5;
      if (/^E[A-Z]{3,}$/.test(name)) score = /^E(NOENT|ACCES|ADDRINUSE|CONNREFUSED|PERM|EXIST|TIMEDOUT|NOTFOUND)$/.test(name) ? 0.72 : 0;
      if (!score) continue;
      if (m[2]) {
        // include the message up to the end of the clause
        const rest = line.slice(m.index + m[0].length);
        const stop = /(?:[.;!?,](?:\s|$)|\s(?:when|because|while|after|before|if|but|and then|so|whenever|every time|on line)\s|$)/.exec(rest);
        const msgLen = Math.min(stop ? stop.index : rest.length, 140);
        if (msgLen > 0) { end = m.index + m[0].length + msgLen; score += 0.05; }
      }
      out.push({ start: m.index, end, score, rule: 'error' });
    }
  }

  // 12) Dockerfile instructions: CMD ["npm", "start"], FROM node:20-alpine, RUN apt-get update
  function extractDockerfile(line, out) {
    const re = /(?:^|[\s(“"'])((FROM|RUN|CMD|COPY|ADD|WORKDIR|EXPOSE|ENV|ENTRYPOINT|ARG|USER|VOLUME|HEALTHCHECK)\s+)/g;
    let m;
    while ((m = re.exec(line))) {
      const s = m.index + m[0].length - m[1].length;
      const k = s + m[1].length;
      const rest = line.slice(k);
      let end = -1;
      let score = 0.86;
      if (rest[0] === '[') { const g = readGroup(line, k); if (g > 0 && /^\[\s*"/.test(rest)) end = g; }
      else if (m[2] === 'FROM') { const t = /^[a-z0-9][\w.\/-]*(?::[\w.-]+)?(?:@sha256:\w+)?(?:\s+(?:AS|as)\s+\w+)?/.exec(rest); if (t && (/[:\/]/.test(t[0]) || /\s(?:AS|as)\s/.test(t[0]))) end = k + t[0].length; }
      else if (m[2] === 'EXPOSE') { const t = /^\d{2,5}(?:\/(?:tcp|udp))?/.exec(rest); if (t) end = k + t[0].length; }
      else if (m[2] === 'WORKDIR' || m[2] === 'VOLUME' || m[2] === 'USER') { const t = /^(?:\/[\w.\/-]*|[a-z_][\w-]*)/.exec(rest); if (t && (m[2] !== 'USER' || /^(root|node|app|nobody|www-data)$/.test(t[0]))) end = k + t[0].length; }
      else if (m[2] === 'ENV' || m[2] === 'ARG') { const t = /^[A-Z_][A-Z0-9_]*(?:=\S+)?/.exec(rest); if (t) end = k + t[0].length; }
      else if (m[2] === 'COPY' || m[2] === 'ADD') { const t = /^(?:--[\w=-]+\s+)*(?:\S+\s+)+?(?:\.\/?|\/[\w.\/-]*)(?=[\s,;.]|$)/.exec(rest); if (t && /[.\/]/.test(t[0])) end = k + t[0].length; }
      else if (m[2] === 'RUN') { const cmd = parseCommand(line, k); if (cmd) { end = cmd.end; score = Math.max(score, cmd.score); } }
      if (end > k) out.push({ start: s, end, score, rule: 'dockerfile' });
    }
  }

  const EXTRACTORS = [extractDockerfile, extractErrors, extractBackticks, extractCommands, extractStatements, extractSQL, extractCalls,
    extractAssignments, extractTags, extractLiterals, extractTokens, extractCSS];

  // ------------------------------------------------------------------
  // Candidate post-processing
  // ------------------------------------------------------------------
  function trimSpan(line, c) {
    let { start, end } = c;
    while (start < end && /\s/.test(line[start])) start++;
    while (end > start && /\s/.test(line[end - 1])) end--;
    // trailing sentence punctuation (but keep ; ) ] } and quote pairs)
    while (end > start && /[.,:!?]/.test(line[end - 1])) {
      const seg = line.slice(start, end);
      if (/\.\.\.$/.test(seg)) break;
      // "docker build -t app ." : a lone dot argument (current directory), not sentence punctuation
      if (line[end - 1] === '.' && /\s/.test(line[end - 2] || '') && /^command/.test(c.rule || '') && /^\s+[a-z]/.test(line.slice(end))) break;
      if (line[end - 1] === ':' && /\)\s*:$|^(?:else|try|finally)\s*:$|\b(?:def|class|if|for|while|elif|with|except)\b[^\n]*:$/.test(seg)) break;
      end--;
    }
    const seg = line.slice(start, end);
    // unbalanced trailing ) or quote
    const count = (s, ch) => s.split(ch).length - 1;
    if (seg.endsWith(')') && count(seg, ')') > count(seg, '(')) end--;
    if (/^["'“]/.test(seg) && count(seg, seg[0]) === 1) start++;
    c.start = start;
    c.end = end;
    return c;
  }

  function technicalCue(line) {
    return CUE_WORDS.test(line);
  }

  /** Merge accepted candidates into non-overlapping spans. */
  function mergeSpans(cands) {
    cands.sort((a, b) => a.start - b.start || b.end - a.end);
    const out = [];
    for (const c of cands) {
      const last = out[out.length - 1];
      if (last && c.start < last.end) {
        if (c.end > last.end) last.end = c.end;
        if (c.score > last.score) { last.score = c.score; last.rule = c.rule; }
      } else out.push({ start: c.start, end: c.end, score: c.score, rule: c.rule });
    }
    return out;
  }

  /**
   * Inline pass for a single line.
   * Returns { spans, best } with spans relative to the line.
   */
  function detectInline(line, ctx) {
    const raw = [];
    for (const ex of EXTRACTORS) {
      try { ex(line, raw); } catch (e) { /* never let one extractor break the rest */ }
    }
    if (!raw.length) return [];
    const lineCue = line.length <= 160 ? technicalCue(line) : null;
    const strongCount = raw.filter((c) => c.score >= 0.8).length + (ctx.runStrong || 0);
    const accepted = [];
    for (const c of raw) {
      trimSpan(line, c);
      if (c.end - c.start < 2) continue;
      let score = c.score;
      if (!c.noBoost && score >= 0.4 && score < ctx.threshold + 0.2) {
        const cue = lineCue != null ? lineCue : technicalCue(line.slice(Math.max(0, c.start - 70), Math.min(line.length, c.end + 50)));
        if (cue || (ctx.runCue && line.length <= 160)) score += 0.1;
        if (strongCount > (c.score >= 0.8 ? 1 : 0)) score += 0.05;
        score += ctx.pageBoost || 0;
      }
      // Dense prose penalty: a "command" that swallowed several plain words
      if (c.words && c.words >= 4 && !/[-\/.=$"']/.test(line.slice(c.start, c.end))) score -= 0.15;
      c.score = score;
      if (score >= ctx.threshold) accepted.push(c);
    }
    return mergeSpans(accepted);
  }

  // ------------------------------------------------------------------
  // Line pass
  // ------------------------------------------------------------------
  function proseStats(t) {
    const words = t.split(/\s+/).filter(Boolean);
    let plain = 0;
    let stops = 0;
    for (const w of words) {
      const clean = w.replace(/^[("'“]+|[)"'”.,!?;:]+$/g, '');
      if (/^[A-Za-z][a-z']*$/.test(clean)) {
        plain++;
        if (STOPWORDS.has(clean.toLowerCase())) stops++;
      }
    }
    return { words: words.length, plain, stops };
  }

  /** Whole-line code signals. Returns { score, family, indent, endsOpen }. */
  function analyzeLine(line) {
    const indentMatch = /^[ \t ]*/.exec(line);
    const indent = indentMatch[0].replace(/\t/g, '    ').length;
    const t = line.trim();
    const res = { score: 0, family: 'none', indent, endsOpen: false, prose: false };
    if (!t) { res.family = 'blank'; return res; }
    if (t.length > 500) { res.prose = true; return res; }
    res.endsOpen = /[{(\[,\\]$/.test(t) || (/:$/.test(t) && /^(if|elif|else|for|while|def|class|try|except|finally|with|async)\b/.test(t));
    const ps = proseStats(t);
    const proseHeavy = ps.words >= 5 && ps.stops / ps.words >= 0.25 && ps.plain / ps.words >= 0.6;
    res.prose = proseHeavy;
    const hit = (score, family) => { if (score > res.score) { res.score = score; res.family = family; } };

    if (/^#!\//.test(t)) hit(0.95, 'shebang');
    if (/^(\$|>>>|\.\.\.|PS [A-Z]:\\[^>]*>|[A-Z]:\\[^>\s]*>|❯|➜)\s+\S/.test(t)) hit(0.88, 'prompt');
    if (/^[}\])]+[;,)]*$/.test(t) || /^}\s*(else|catch|finally)\b.*\{?$/.test(t) || /^(end|fi|done|esac|endif|end if|endfor|endwhile|wend|\};?)$/.test(t)) hit(0.45, 'closer');
    if (/^[{\[]$/.test(t)) hit(0.45, 'closer');
    if (/^(else|try|finally):$/.test(t) || /^except(\s+[\w.]+(\s+as\s+\w+)?)?:$/.test(t)) hit(0.82, 'py');
    if (/^(?:async\s+)?def\s+\w+\s*\(.*\)\s*(->\s*.+)?:$/.test(t) || /^class\s+\w+(\(.*\))?:$/.test(t)) hit(0.92, 'py');
    if (/^for\s+[\w, ()]+\s+in\s+\S.*:$/.test(t) || /^with\s+.+\s+as\s+\w+:$/.test(t)) hit(0.85, 'py');
    if (/^(if|elif|while)\s+.+:$/.test(t)) {
      const cond = t.replace(/^(if|elif|while)\s+/, '').slice(0, -1);
      if (/[=<>!()\[\].]|\b(not|is|in|and|or|True|False|None)\b/.test(cond) || /^[a-z_][\w]*$/.test(cond) && !STOPWORDS.has(cond)) hit(0.82, 'py');
    }
    if (/^(?:\/\/|#|--|\/\*|\*\/?|<!--|;;|REM\s)/.test(t) && !/^#{1,6}\s+[A-Z]/.test(t)) hit(0.32, 'comment');
    if (/^#\s/.test(t) || /^#{2,}\s/.test(t)) hit(0.25, 'comment');
    if (/^@[A-Za-z_][\w.]*(\(.*\))?$/.test(t)) hit(0.8, 'decorator');
    if (/^[.#]?[A-Za-z*][\w-]*(?:[\s>+~,]{1,3}[.#:]?[\w()-]+|[.#:][\w()-]+){0,8}\s*\{$/.test(t) && !proseHeavy) hit(0.72, 'css');
    if (/^-{0,2}[a-z-]{3,30}\s*:\s*[^;]+;$/.test(t) && !proseHeavy) hit(0.78, 'css');
    if (/^"[^"]+"\s*:\s*.+,?$/.test(t)) hit(0.76, 'json');
    if (/^<\/?[A-Za-z][\w:-]*(\s[^<>]*)?\/?>/.test(t) && />$/.test(t)) hit(0.8, 'html');
    if (/^-?\s*[A-Za-z_][\w.-]*:(\s+\S.*)?$/.test(t) && !proseHeavy) {
      const val = t.split(':').slice(1).join(':').trim();
      const vps = proseStats(val);
      if (!val || vps.words <= 4) hit(0.34, 'yaml');
    }
    if (/^-\s+[\w"'-]+$/.test(t)) hit(0.2, 'yaml-item');
    if (t === '---' || t === '...') hit(0.2, 'yaml');
    if (/;$/.test(t) && /[=()\[\]{}]|\b(return|break|continue|import|using|package)\b/.test(t) && !proseHeavy) hit(0.76, 'stmt');
    if (/\{$/.test(t) && /[()=]|\b(if|else|for|while|function|class|switch|try|do|=>)\b/.test(t) && !proseHeavy) hit(0.75, 'stmt');
    if (/,$/.test(t) && !proseHeavy && /^["'\w$.\[{(-]+/.test(t) && ps.plain <= 3) hit(0.3, 'cont');

    // symbol density
    const symbols = (t.match(/[{}()\[\];=<>*\/&|$#@%^~\\_]/g) || []).length;
    const density = symbols / t.length;
    if (symbols >= 2 && density > 0.12 && !proseHeavy && ps.plain <= 3 && t.length >= 4) hit(Math.min(0.58, 0.3 + density), 'dense');

    if (proseHeavy && res.family !== 'comment' && res.score < 0.85) res.score *= 0.4;
    return res;
  }

  function coverage(line, spans) {
    const nonSpace = line.replace(/\s/g, '').length;
    if (!nonSpace) return 0;
    let covered = 0;
    for (const s of spans) covered += line.slice(s.start, s.end).replace(/\s/g, '').length;
    return covered / nonSpace;
  }

  // ------------------------------------------------------------------
  // Main entry point
  // ------------------------------------------------------------------
  /**
   * @param {string} text  The text run.
   * @param {object} [options]
   * @param {number} [options.threshold=0.6]
   * @param {string} [options.sensitivity] conservative | balanced | aggressive
   * @param {number} [options.pageBoost=0] 0..0.1 extra confidence on technical pages
   * @param {boolean} [options.inline=true]
   * @param {boolean} [options.block=true]
   */
  function detect(text, options) {
    options = options || {};
    const threshold = options.threshold != null ? options.threshold : (THRESHOLDS[options.sensitivity] || THRESHOLDS.balanced);
    const wantInline = options.inline !== false;
    const wantBlock = options.block !== false;
    if (!text || text.length < 2) return [];
    if (text.length > 50000) text = text.slice(0, 50000);
    if (!/[A-Za-z]/.test(text)) return [];

    // Lines with offsets
    const lines = [];
    let pos = 0;
    for (const part of text.split('\n')) {
      lines.push({ text: part, start: pos });
      pos += part.length + 1;
    }
    const runCue = technicalCue(text);
    const ctx = { threshold, pageBoost: Math.max(0, Math.min(0.1, options.pageBoost || 0)), runCue, runStrong: 0 };

    // 1. inline pass on every line + line analysis
    for (const L of lines) {
      L.info = analyzeLine(L.text);
      L.spans = L.text.trim() ? detectInline(L.text, ctx) : [];
      L.cov = coverage(L.text, L.spans);
      L.inlineBest = L.spans.reduce((m, s) => Math.max(m, s.score), 0);
      L.code = false;
    }

    // 2. decide whole-code lines
    const nonEmpty = lines.filter((L) => L.info.family !== 'blank');
    const multi = nonEmpty.length >= 2;
    for (const L of lines) {
      if (L.info.family === 'blank') continue;
      const strongLine = L.info.score >= threshold;
      const fullyCovered = L.cov >= 0.9 && L.spans.length > 0;
      // A line made of several separate snippets with prose between them is not one block.
      L.code = strongLine || fullyCovered;
    }

    if (multi) {
      const idx = lines.map((L, i) => i).filter((i) => lines[i].info.family !== 'blank');
      const prevCode = (k) => k > 0 && lines[idx[k - 1]].code;
      const nextCode = (k) => k < idx.length - 1 && lines[idx[k + 1]].code;
      for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        for (let k = 0; k < idx.length; k++) {
          const L = lines[idx[k]];
          if (L.code) continue;
          const info = L.info;
          const p = prevCode(k);
          const n = nextCode(k);
          const prevL = k > 0 ? lines[idx[k - 1]] : null;
          let make = false;
          if (info.family === 'closer' && (p || n)) make = true;
          else if (info.family === 'comment' && p && n) make = true;
          else if (info.score >= 0.3 && !info.prose && p && n) make = true;
          else if (info.score >= 0.3 && !info.prose && p && prevL && (prevL.info.endsOpen || info.indent > prevL.info.indent)) make = true;
          else if (!info.prose && p && prevL && prevL.info.endsOpen && info.indent > prevL.info.indent && L.text.trim().length < 160) make = true;
          else if (info.family === 'comment' && n && !info.prose) make = true;
          if (make) { L.code = true; changed = true; }
        }
        if (!changed) break;
      }
      // YAML / key-value runs: 3+ consecutive weak kv lines
      let runStart = -1;
      for (let k = 0; k <= idx.length; k++) {
        const L = k < idx.length ? lines[idx[k]] : null;
        const isKV = L && !L.code && /^yaml/.test(L.info.family) && !L.info.prose;
        if (isKV && runStart < 0) runStart = k;
        if (!isKV && runStart >= 0) {
          if (k - runStart >= 3) for (let q = runStart; q < k; q++) lines[idx[q]].code = true;
          runStart = -1;
        }
      }
    }

    // 3. emit
    const result = [];
    for (const L of lines) {
      if (L.info.family === 'blank') continue;
      if (L.code) {
        if (!wantBlock && !wantInline) continue;
        const lead = /^\s*/.exec(L.text)[0].length;
        const trail = /\s*$/.exec(L.text)[0].length;
        const s = L.start + lead;
        const e = L.start + L.text.length - trail;
        if (e <= s) continue;
        const kind = 'block';
        if (!wantBlock) {
          // block highlighting off: still allow its inline snippets
          if (wantInline) for (const sp of L.spans) result.push({ start: L.start + sp.start, end: L.start + sp.end, kind: 'inline', score: sp.score, rule: sp.rule });
          continue;
        }
        result.push({ start: s, end: e, kind, score: Math.max(L.info.score, L.inlineBest), rule: 'line:' + (L.info.score >= L.inlineBest ? L.info.family : (L.spans[0] && L.spans[0].rule)) });
      } else if (wantInline) {
        for (const sp of L.spans) result.push({ start: L.start + sp.start, end: L.start + sp.end, kind: 'inline', score: sp.score, rule: sp.rule });
      }
    }
    return result;
  }

  return {
    detect,
    BOUNDARY,
    THRESHOLDS,
    _internals: { analyzeLine, detectInline, classifyToken, scanExpr, parseCommand }
  };
});
