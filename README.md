# Repertório

Songbook PWA para iPad (suporte de microfone). Sem build: HTML/CSS/JS puros em app/.

## Rodar local
    npm install                      # só para os testes/importador (playwright-core)
    node tools/serve.mjs --port 8080 --host 0.0.0.0   # abre http://<ip-do-computador>:8080 no iPad (mesma rede)

## Importar músicas (precisa do Google Chrome instalado)
    node tools/import.mjs https://www.cifraclub.com.br/artista/musica/ --style raiz
    node tools/import.mjs https://www.letras.mus.br/artista/musica/      # só letra (mantém cifra já importada)
    node tools/import.mjs --list urls.txt                                # lote: uma URL por linha, estilo opcional depois; # comenta
    opções: --style raiz|universitario  --delay 5000 --jitter 3000  --force  --dry-run  --reindex  --out app/data
Gera app/data/songs/<id>.json e reconstrói app/data/index.json. Pula URLs já importadas (use --force).
Estilo sem --style fica "raiz" com styleConfirmed:false (revisar).

## Testes
    npm test     # transposição + ponta a ponta no Chromium (navegação, próxima, filtro/ordenar, rolagem, tom, offline) e capturas em screenshots/

## No ar
https://luanfelipecarvalho.github.io/Musicas/

Cada push em `main` publica a pasta `app/` (GitHub Actions, `.github/workflows/pages.yml`). No iPad, abra esse endereço no Safari e use Compartilhar → Adicionar à Tela de Início. Os caminhos são relativos, então o app funciona nesse subcaminho `/Musicas/`.

A origem em **Settings → Pages → Build and deployment** é **GitHub Actions**. O token da Action não consegue ligar o Pages sozinho; isso só precisa ser feito uma vez.

## Offline / atualização
O Service Worker (app/sw.js) guarda o app e todas as músicas. Depois de mudar qualquer arquivo ou importar músicas, aumente VERSION em app/sw.js
para os aparelhos baixarem a versão nova (precisa estar online uma vez). Service Worker só funciona em HTTPS (ou localhost): para o iPad, hospedar com HTTPS.
