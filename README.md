# Palco — apresentador de slides (iPad + TV)

Web app estático (sem build). Abre **PDF**, **PPTX** e imagens. O iPad mostra slide + notas + preview da TV e recebe anotações do Apple Pencil; a TV mostra só o slide com as anotações em tempo real.

## Hospedar (precisa de HTTPS)
Suba esta pasta em qualquer hospedagem estática: GitHub Pages, Netlify Drop (arrastar a pasta), Cloudflare Pages, Vercel.
No iPad: abra a URL no Safari ▸ Compartilhar ▸ **Adicionar à Tela de Início** (abre em tela cheia e funciona offline depois da 1ª visita).

## Conectar a TV
- **A. Segunda tela no mesmo aparelho** (USB-C/HDMI ou AirPlay estendido; Stage Manager): menu TV ▸ *Abrir janela da TV*, arraste para a tela externa e toque nela (tela cheia).
- **B. Outro aparelho** (notebook/Apple TV/Smart TV com navegador): TV ▸ *Ativar conexão*, abra o endereço no outro aparelho e digite o código. Usa PeerJS (WebRTC); a nuvem pública gratuita faz só o pareamento — os slides vão direto entre os aparelhos.
  Servidor próprio: `localStorage.setItem('palco-peer', JSON.stringify({host:'seu.host',port:443,path:'/',secure:true}))` nos dois aparelhos.
- **C. Espelhamento AirPlay**: menu ⋯ ▸ *Modo limpo*.

## Atalhos
→ ← Espaço PageUp/PageDown (clickers) · B tela preta · F congelar TV · P caneta · H marca-texto · E borracha · L laser · ⌘Z desfazer

## Limites conhecidos
- PPTX é renderizado de forma aproximada (sem gráficos, SmartArt, efeitos, animações, EMF). Para fidelidade total exporte PDF.
- .ppt/.key não são lidos (Keynote: Exportar para ▸ PDF).

---

## Instalar o Palco em cada plataforma

| Plataforma | Como |
|---|---|
| **Qualquer um (PWA)** | Abra `https://omegaprodcontato-max.github.io/Palco/` → Compartilhar › *Adicionar à Tela de Início* (iOS) / *Instalar app* (Chrome, Edge, Android). |
| **Windows** | Baixe `Palco Setup x.y.z.exe` (Actions › *Instaladores desktop* › artifacts, ou Releases). O SmartScreen avisa porque o instalador não é assinado: *Mais informações › Executar assim mesmo*. |
| **macOS** | Baixe o `.dmg`, arraste para Aplicativos. Como não é assinado/notarizado: clique direito › *Abrir* na primeira vez. |
| **Linux** | `.AppImage` (chmod +x) ou `.deb`. |
| **Android** | Baixe o `.apk` (Actions › *App Android*), permita "instalar apps desconhecidos". |
| **iPhone / iPad** | Pela sua conta Apple Developer, veja abaixo. |

Os workflows rodam manualmente (*Run workflow*) ou ao criar uma tag `vX.Y.Z` (os arquivos vão para a Release).

### iPhone / iPad (conta Apple Developer)
Precisa de um Mac com Xcode 15+.
1. `git clone` este repositório e rode `npm install && npm run cap:sync`.
2. `npx cap open ios` (abre `ios/App/App.xcworkspace`; precisa do CocoaPods: `sudo gem install cocoapods`).
3. Em *Signing & Capabilities* escolha o seu **Team** e, se precisar, troque o Bundle Identifier (`com.omegaprod.palco`) por um único da sua conta.
4. Conecte o aparelho, selecione-o e ▶︎ **Run** (instala direto) — ou *Product › Archive › Distribute App* para **TestFlight / App Store Connect**.

### Escolher a tela da apresentação
Engrenagem ⚙ › **Telas**: lista os monitores/TVs, botões *Identificar* (mostra um número em cada tela), *Abrir na tela escolhida* e opção de abrir sozinho ao carregar um arquivo.
- **Windows/macOS/Linux (app)**: tela cheia na tela escolhida; com uma só tela abre em janela.
- **Chrome/Edge no computador**: precisa permitir "Gerenciar janelas".
- **iPad/iPhone/Android (app)**: usa a tela externa (HDMI/USB-C ou AirPlay em modo *estendido* no iPad; Miracast/HDMI no Android).
- **Safari no iPad (sem o app)**: o navegador não deixa escolher a tela — use o app, ou "Abrir janela da TV" e arraste.

### Desenvolvimento
```
npm install
npm start            # app desktop (Electron)
npm run dist         # gera o instalador da plataforma atual em dist/
npm run cap:sync     # copia o web app para ios/ e android/
```

### Status de testes (honesto)
Testado: web app (Chromium), app Electron em Linux (xvfb, 1 tela). **Não testado**: instaladores Windows/macOS, plugin nativo iOS (Swift) e Android (Java) em aparelhos reais, seleção entre 2+ monitores reais. Os workflows de CI compilam Android e iOS para detectar erros de compilação.
