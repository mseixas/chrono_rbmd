# Prompt — Upgrade do Shadowbox (óculos Meta Ray-Ban Display)

> Pronto para colar numa sessão nova do Claude Code aberta em `C:\Users\muril\Desktop\rbmd`. **Ainda não executado.** Revisado em 2026-11-15 contra a documentação oficial da Meta (ver "Fontes" no fim).

---

## Contexto

Leia `CLAUDE.md` e `HANDOFF.md` (seções 4 e 5.3) antes de começar. Vamos fazer um upgrade **apenas** em `shadowbox/` (a versão dos óculos). **Não mexa** em `shadowbox-mobile/`, `shadowbox-xr/` nem nos outros apps.

O app hoje é um único `shadowbox/index.html` (~33 KB, ES5 com `var`, 600×600, D-pad com `.focusable`). Ele tem `lang` (pt/en/es), `sel = {mode, level}`, `TOKENS`/`COMBO_TOKENS`, `buildPool(level)`, `nextItem()`, `startSession()`, `startLearn()`, `show(screen)`, `beep()`/`flash()`. Os modos são `random`, `seq` e `learn` (Aprender). Os níveis são 1, 2 e 3 (combos 1.0, 2.0 e 3.0).

Se algo neste prompt contradisser o que você encontrar, confirme na doc (`https://wearables.developer.meta.com/docs/develop/webapps/build/`, ou pelo MCP `meta-wearables-docs` com `search_webapps_docs`) e me avise antes de seguir.

## Decisões de stack (opt-outs explícitos)

- **Sem React e sem o UI Toolkit.** A skill `ai-glasses-webapp-ui` recomenda o Toolkit React para apps novos; esta decisão é uma exceção explícita. Continuamos em HTML + JS puro, sem build, sem npm.
- **Não usar a skill `ai-glasses-webapp-publish`.** Ela faz deploy na Vercel. Aqui o deploy é GitHub Pages, e eu subo os arquivos manualmente.
- Código em **ES5 com `var`**, como o `CLAUDE.md` pede. Os exemplos da doc são em ES modernos e TypeScript: traduza, não copie.

## Regras que continuam valendo

- Siga `CLAUDE.md` para os apps dos óculos: 600×600, fundo `#000`, `.focusable` com `min-height:88px`, meta `mrbd-web-app-capable`, chaves de storage com prefixo `mrbd_`.
- **Todo beep continua pareado com flash visual.** A doc só confirma `speechSynthesis`, não o beep por Web Audio.
- **Todo comando por voz precisa ter equivalente no D-pad.** A doc da Meta é explícita: WebMCP é acelerador, nunca o único caminho.
- Não prometa o que o hardware não entrega (detecção de socos, áudio garantido por Web Audio, etc.).
- Não faça deploy nem use automação de navegador. Eu subo os arquivos manualmente no GitHub.
- Não faça commit sem eu pedir.

## O que implementar

### 1. Cache offline

- Crie `shadowbox/sw.js`, um Service Worker com `CACHE = 'shadowbox-v1'`.
- No `install`, faça precache de `./`, `./index.html` e dos arquivos de ícone e manifesto (item 5). **A doc avisa que a instalação falha se uma URL obrigatória do precache não existir**, então confira que todas as URLs listadas existem.
- Use estratégia cache-first com atualização em segundo plano.
- No `activate`, apague **apenas** os caches com prefixo `shadowbox-` que não sejam o `CACHE` atual. A doc manda remover caches obsoletos por prefixo.
- **Não use `skipWaiting()`** por padrão: um worker novo fica em espera até as abas antigas fecharem, e isso é o comportamento seguro para um app pequeno. Se quiser ativação imediata, justifique no relatório.
- Registre o SW em `index.html` depois do `load`, com `navigator.serviceWorker.register('./sw.js').catch(...)`, dentro de `if ('serviceWorker' in navigator)`. Use caminho **relativo** (`./sw.js`). Se o registro falhar, o app segue funcionando normalmente.
- Escreva num comentário no topo do `sw.js` que, a cada mudança do app, é preciso incrementar `CACHE`, senão os óculos continuam com a versão antiga.
- Exige HTTPS, e o GitHub Pages já serve assim. Não teste via `file://`.
- **Limite da doc:** a primeira visita precisa de rede. O offline só vale depois de uma abertura online com o worker instalado. Teste nessa ordem.

### 2. Comandos para a Meta AI (WebMCP)

Registre ferramentas em `document.modelContext` para eu poder dizer, por voz, algo como "Combos 2.0 em sequência".

**Regras da doc que mudam o desenho:**

- **Só `type`, `description` e a lista `required` do `inputSchema` são lidos.** `enum`, `minimum`, `maximum`, `default` e `items` são descartados e **não são validados**. Por isso: `level` é `type: 'integer'` com a descrição "1, 2 or 3", e `mode` é `type: 'string'` com a descrição "sequence, random or training". Os dois são validados dentro de `execute`.
- Não use tipos `array` ou `object`. Nada aqui precisa deles.
- Descrições curtas: **parâmetro até ~256 caracteres, tool até ~1024**. Elas são gastas em todo turno.
- **Registro protegido.** Use um helper único, `safeRegister(tool)`:
  - envolva `registerTool` em `try/catch`;
  - só encadeie `.then(undefined, onErr)` se o retorno for "thenable" (`typeof r.then === 'function'`). **Não use `.catch` direto**: em algumas builds o retorno não tem `.catch` e a chamada quebra com `registerTool(...).catch is not a function`;
  - um erro em uma tool não pode impedir o registro das outras.
- **Nomes:** prefixo `shadowbox_` + verbo + substantivo, com menos de 57 caracteres e sem colisão nos primeiros 57. Nomes reservados, que são rejeitados **em silêncio**: `openUrl`, `goBack`, `goForward`, `reload`, `getCurrentUrl`, `getPageTitle`, `getPageText`.
- Tools previstas:
  - `shadowbox_get_status` — **somente leitura** (`annotations: {readOnlyHint: true}`): devolve modo, nível, se há sessão ativa e a config atual. A doc pede uma tool de estado para o assistente se orientar antes de agir.
  - `shadowbox_start_combos` — inicia a sessão (item abaixo).
  - Opcional: `shadowbox_stop_session`, só se for simples.
- **Ferramentas são aditivas.** O app continua 100% operável pelo D-pad.
- **Eligibilidade é decidida uma vez, quando o app abre.** Feature detect: `if (document.modelContext && document.modelContext.registerTool) { registerTools(); }`. Se as ferramentas não aparecerem no teste, **relance o app** antes de concluir que quebrou. Em nenhum caso o app pode quebrar quando a API não existir.
- Registre **uma vez**. Registrar o mesmo nome duas vezes gera `InvalidStateError`.

**Mapeamento:**

- `start_combos` recebe `level` (integer 1–3) e `mode` (string). Valores fora da faixa **não** devem ser aceitos em silêncio: retorne o JSON de erro com `next_action` pedindo para o assistente repetir com um valor válido.
- `sequence` vira `sel.mode='seq'`.
- `random` vira `sel.mode='random'`.
- `training` vira o modo `learn` (Aprender, cards de estudo). **Estou assumindo que "treino" = Aprender.** Deixe isso claro num comentário e me avise no relatório final.
- A `description` da tool e dos parâmetros deve ser em inglês e citar as frases esperadas ("combos 1.0 in sequence", "combos 2.0 random", "combos 3.0 training"), para a Meta AI casar o pedido.

**Formato de resposta (importante):**

- **Toda resposta tem `next_action`**, dizendo se o assistente deve chamar outra tool ou parar e falar. Ex.: `"Confirm in one short sentence. Stop and talk."`. A fala encerra o turno, então não conte com "fale X e depois chame Y".
- **Erro tratável é resultado normal, não exceção.** Ex.: `{"error": true, "message": "Level 4 does not exist.", "next_action": "Ask the wearer for level 1, 2 or 3, then call again."}`. Não existe flag de falha na resposta (`isError` é descartado). **Lance exceção só para o que o modelo não consegue resolver**, e para cancelamento.
- Retorne o **estado novo** em toda mutação (modo, nível, sessão ativa).
- **Limite de 10 s por `execute`.** Não espere a fala terminar nem o beep: dispare e retorne.
- **Mude o estado pelo mesmo caminho que o D-pad usa** (a mesma função que o botão chama), para a tela re-renderizar. Se a tool mudar só a variável, a tela fica desatualizada enquanto o usuário olha para ela.
- Valide todos os argumentos dentro de `execute`. O assistente escolhe os valores, e nada força o `inputSchema`.

**Início direto:**

- A tool inicia a sessão **sem passar pela tela de config**, usando os valores salvos (`mrbd_shadowbox_cfg`) ou os padrões atuais.
- **Idioma:** quando a sessão for iniciada por voz, force `lang='en'` e pule a tela de idioma. Deixe uma constante no topo do script, `VOICE_LANG = 'en'`, para eu trocar depois. A chamada pelo D-pad continua seguindo o seletor PT/EN/ES.

**Limites conhecidos:**

- Meta AI só chama as tools com o app aberto na frente.
- Não use os nomes reservados listados acima.
- **Cuidado com gesto de usuário.** Uma sessão iniciada por voz não tem gesto do toque. Pode ser que `AudioContext` fique suspenso e o beep não toque. O flash visual cobre isso. **Teste no aparelho**; não é confirmado pela doc.

### 3. Leitura em voz alta dos números dos combos

Use `window.speechSynthesis` com `SpeechSynthesisUtterance`. **Faça feature detect dos dois** antes de usar.

**Fatos da doc (que valem para o código):**

- Sai pelo alto-falante dos óculos, sem prompt de permissão.
- **Só existe uma voz**: `Default`, `en-US`. `voice` é aceito e ignorado. `voiceschanged` não dispara.
- **`volume` é ignorado**: a fala usa o volume do sistema.
- **`boundary` e `mark` nunca disparam.** Use só `onstart`, `onend` e `onerror`.
- `rate` é limitado entre 0,1 e 10. Use ~1.0–1.2.
- **`cancel()` gera `end`, não `error`.** Por isso, use um contador de geração: cada fala guarda seu número, e `onend`/`onerror` só mexem na tela se a geração ainda for a atual. Padrão da doc:
  ```js
  var speechGeneration = 0;
  function speakNumbers(text) {
    var gen = ++speechGeneration;
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = 1.1;
    u.onend = function () { if (gen === speechGeneration) hideSpeaking(); };
    u.onerror = function () { if (gen === speechGeneration) { hideSpeaking(); } };
    showSpeaking();
    speechSynthesis.speak(u);
  }
  ```
- `pause()`/`resume()` reiniciam a fala do começo. Não use para sincronizar com o combo.
- **Não confirmo `audio-busy`** como erro específico: a doc não o cita. Trate qualquer `event.error` de forma genérica e silenciosa.

**O que fazer:**

- Leia o **número** do combo (1 a 18), em inglês, e não os golpes:
  - Um combo: `"four"`.
  - Dois: `"two and fourteen"`.
  - Três: `"two, fourteen and twelve"`.
  - Faça uma função `numToWord(n)` para 1–18 e `speakCombo(nums)`.
- A voz é **sempre em inglês**, mesmo com a interface em PT/ES, porque os números são o identificador a decorar. Registre isso num comentário.
- Ajuste `rate` para a fala caber no intervalo entre combos mesmo com o intervalo curto da config. Limite pelo tempo disponível.
- **Não substitui o visual.** O número em chip grande continua aparecendo como hoje. Mantenha `sigCombo()` (beep curto + flash) ou troque pelo equivalente que não atrapalhe a fala. Se `speechSynthesis` não existir, o app segue só com visual.
- Adicione na tela de config um item **"Voz: ligada/desligada"**, navegável por D-pad como os outros, persistido em `mrbd_shadowbox_voice`. Padrão: ligada. Traduza o rótulo em PT/EN/ES. Isso atende à doc, que pede ao usuário poder ativar, desativar e parar a fala opcional.
- No modo Aprender, **não** leia em voz alta, a menos que seja trivial e opcional.

### 4. QR code de instalação

- A doc confirma: **um QR com a URL simples não é reconhecido**. O QR precisa conter o deep link `fb-viewapp://web_app_deep_link?appName=<nome>&appUrl=<url-https>`. O parser rejeita `appUrl` em HTTP. Faça o URL-encode do `appUrl`.
- A URL do app é `https://mseixas.github.io/rbmd/shadowbox/`. Atenção: o `HANDOFF.md` ainda cita `mrbd-apps`, que está errado. Vale o `CLAUDE.md`: o repositório é `mseixas/rbmd`.
- **Gerar o QR:** a doc recomenda a ferramenta oficial, **"View on Glasses QR"** da extensão Meta Ray-Ban Display Simulator (Chrome), ou o plugin AI Coding. Se a ferramenta oficial estiver disponível, prefira-a. Se gerar localmente, use `shadowbox/qr-install.png` com alta resolução, quiet zone, fundo branco e módulos pretos.
- **Valide** decodificando o PNG com alguma lib (ex.: `jsqr` ou `pyzbar`) e confirmando que a string é exatamente o deep link esperado. Mostre a string no relatório.
- **Meta no título e na descrição.** O diálogo de instalação mostra o nome do app. Coloque `<meta name="application-name" content="Shadowbox">` no `<head>`, para o nome não depender do `<title>`. Como o app não foi revisado, o óculos o marca como não verificado; a descrição ajuda o usuário a reconhecer o app.
- **Quem lê o QR — confirmar antes de escrever o LEIA-ME.** A doc diz que o QR é reconhecido **pelos óculos** ("when the wearer looks at the code with their glasses"). Uma nota anterior deste prompt dizia que era o app Meta AI no celular. Não escreva nenhuma das duas versões como certa até checar a página "Test" da doc.
- Anote o fluxo final num `shadowbox/LEIA-ME.txt` curto.
- Opcional, fora do escopo deste upgrade: a API `navigator.install()` permite um botão de instalação dentro da própria página, sem QR. Só se você pedir.

### 5. Ícone do app (manifesto Meta)

**A doc contradiz a versão anterior deste prompt.** O óculos não lê `<link rel="icon">` nem favicon: ele busca um manifesto próprio da Meta, num caminho relativo à URL de abertura.

- Crie `shadowbox/.well-known/meta-wearables-manifest.json`, já que o app é aberto por URL direta. Campos:
  - `name` (não vazio, até 100 caracteres), por exemplo `"Shadowbox"`;
  - `description` (opcional, texto puro);
  - `icon`: `{"src": "icon.svg", "type": "monochrome"}` (`src` resolve contra o próprio manifesto, então `icon.svg` vira `.well-known/icon.svg`);
  - `theme_color` (ex.: `#000000` ou outra cor do app) **ou** um gradiente com pelo menos duas cores. Um dos dois, ou ambos.
- **Arte do ícone:** monocromática e transparente, pensada para uma área de 64×64. O sistema aplica o material e a cor; **a cor viva não vem da arte**, vem de `theme_color` ou do gradiente. Logo, o item antigo "cor viva sobre fundo escuro" não se aplica: a arte deve ser uma silhueta clara sobre transparência, derivada da luva de boxe.
- Formato: **PNG, WebP ou SVG** (a doc aceita SVG, até 512 KiB). A versão antiga deste prompt dizia que SVG não funcionava e pedia cinco PNGs. Isso não se sustenta: remova os `icon-96/180/192/512.png` e o `manifest.webmanifest` padrão do plano.
- Limites: manifesto até 64 KiB; resposta do ícone até 2 MiB.
- **Ainda não confirmado:** a versão antiga citava "PNG com mais de 52×52 px". Não encontrei isso na doc. Não aplique sem confirmar.
- Visualize o resultado no **App Icon Generator** da Meta (`https://meta.github.io/meta-ray-ban-display-ui-toolkit-web/utilities/app-icons/`) antes de dar por pronto. A doc pede verificar os estados default, focado, pressionado, carregando e de fallback no aparelho.
- **Risco de publicação a verificar:** o GitHub Pages usa Jekyll, que por padrão ignora arquivos e pastas que começam com ponto. **Não verifiquei se `.well-known/` é servida.** Depois do deploy, abra `https://mseixas.github.io/rbmd/shadowbox/.well-known/meta-wearables-manifest.json` e confirme que retorna o JSON. Se não retornar, a solução envolve um arquivo `.nojekyll` na raiz do repositório, que afeta todos os apps. **Não faça isso sem me perguntar.**
- Não adicione `<link rel="icon">` nem `apple-touch-icon` por causa do óculos. Se precisar de favicon para o navegador, é outra decisão.

## Validação (obrigatória antes de entregar)

1. Chaves e tags balanceadas. Extraia o JS de `index.html` e `sw.js` e rode `node --check` em cada um.
2. Valide o JSON do manifesto (parse sem erro, `name` preenchido, `icon.type` = `monochrome`, há `theme_color` ou gradiente com ≥2 cores).
3. Teste no Simulador da Meta (extensão do Chrome, 600×600) ou, se não der, em headless a 600×600. Confirme que a navegação por D-pad e Enter funciona em todas as telas, incluindo o novo item "Voz".
4. **Teste das tools com a API real, não só com mock.** No Simulador, a lista de tools e o chat log mostram as chamadas. No desktop, chame como o host faz:
   ```js
   var tools = await document.modelContext.getTools();
   var tool = tools.find(function (t) { return t.name === 'shadowbox_start_combos'; });
   var raw = await document.modelContext.executeTool(tool, JSON.stringify({level: 2, mode: 'sequence'}));
   ```
   Confirme que `getTools()` lista **todas** as tools (uma lista curta indica registro interrompido). Mostre o `raw` no relatório. A sessão deve começar direto, em inglês, sem tela de config.
5. **Mock de `document.modelContext`** só como complemento, e ele precisa cobrir três casos: `registerTool` que retorna não-thenable, `registerTool` que lança síncrono, e `registerTool` que retorna promise rejeitada. Em todos, o app deve renderizar e as outras tools devem continuar registradas. Um mock que sempre devolve `Promise.resolve()` não prova nada.
6. Verifique que nenhum nome de tool é reservado e que nenhum par colide nos primeiros 57 caracteres.
7. Confirme que o app abre normalmente quando `document.modelContext`, `speechSynthesis` e `serviceWorker` **não** existem (simule removendo os objetos no teste).
8. Rode o app num servidor local (`localhost` conta como contexto seguro) e confirme que, após uma primeira visita online, ele carrega offline. Lembre que a doc exige rede na primeira visita.
9. Liste o que você **não** conseguiu verificar fora dos óculos. Principalmente: `.well-known` no GitHub Pages, o fluxo do QR, o volume da fala e o comportamento de `AudioContext` na sessão por voz.

## Entrega

- Arquivos novos ou alterados, em lista (`shadowbox/index.html`, `shadowbox/sw.js`, `shadowbox/.well-known/meta-wearables-manifest.json`, `shadowbox/.well-known/icon.svg` ou PNG, `shadowbox/qr-install.png`, `shadowbox/LEIA-ME.txt`).
- O que testar nos óculos, na ordem: instalar via QR, abrir o app, ouvir a voz dos números, testar o comando "Combos 2.0 em sequência" com o Modo Desenvolvedor ligado, relançar o app se as ferramentas não aparecerem, e abrir o app sem internet depois de uma primeira abertura online.
- Pontos em aberto ou suposições:
  - "treino" = Aprender (principal);
  - `.well-known` servido pelo GitHub Pages;
  - quem lê o QR (óculos ou celular);
  - o limite de 52 px, não confirmado.
- Proponha, **sem aplicar**, um parágrafo para o `CLAUDE.md` registrando as capacidades novas (WebMCP, speechSynthesis, Service Worker, manifesto de ícone da Meta, QR por deep link) e a correção do nome do repositório no `HANDOFF.md`.

---

## Fontes

- Documentação oficial de Web Apps da Meta, via MCP `meta-wearables-docs` (`search_webapps_docs`): WebMCP (overview, disponibilidade, lista de tools, executeTool), Text to speech, Offline support/Storage, App icons, QR code / deep link, `navigator.install()`.
- Skill `ai-glasses-webapp-webmcp` (regras de registro, `next_action`, validação de argumentos, limite de 10 s).
- Skill `ai-glasses-webapp-build` e `ai-glasses-webapp-ui`: usadas só para as regras gerais dos óculos. A recomendação de React/Toolkit não se aplica (opt-out acima).
- Skill `ai-glasses-webapp-publish`: não aplicada (Vercel).
- Não carreguei as skills `ai-glasses-webapp-test` e `ai-glasses-webapp-device`. Elas assumem um projeto npm e podem trazer checagens úteis para o item de validação.
