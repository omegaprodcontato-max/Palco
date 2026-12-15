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
