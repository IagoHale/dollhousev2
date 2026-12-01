# caixa

**Um estúdio de mundos 3D que vive no navegador — com salas multiplayer para montar e jogar com os amigos.**
O caixa abre direto na **entrada de salas**: nick, upload do PNG do personagem, entrar com código ou criar uma sala como **admin**. O editor não fica na entrada — ele abre para o admin depois que a sala é criada, enquanto os convidados aguardam. Quando o admin clica em **começar partida**, o mundo é enviado e todo mundo joga junto.

| entrada do caixa | admin monta o mundo na sala |
| --- | --- |
| ![Entrada com nick, PNG do personagem, criar e entrar em sala](docs/preview-lobby.webp) | ![Editor aberto com a barra da sala](docs/preview-room.webp) |

| convidado aguardando o admin | partida em dupla |
| --- | --- |
| ![Sala de espera com código e jogadores](docs/preview-waiting.webp) | ![Dois jogadores no mundo](docs/preview-play.webp) |

## O que dá para fazer

- **Entrada de sala**: nick obrigatório, upload do PNG do personagem, criar sala como admin ou entrar com um código de 4 caracteres.
- **Editor do admin**: ao criar a sala, o admin cai no editor com uma barra de sala — código, link, jogadores, **começar partida** e fechar sala.
- **Avatares PNG**: cada jogador envia uma imagem na entrada. Ela vira um sprite 2D estático, sem animação, com a **mesma altura** para todos (a largura segue o formato da imagem). O PNG é enviado junto do jogador na sala.
- **Tamanho individual**: durante a partida, o admin vê um controle de tamanho para **cada jogador** na lista da sala e pode ajustar cada um separadamente (50%–200%). Os convidados não têm esse controle.
- **Personagem 5×**: a altura-base padrão é **9 unidades** (1,8 × 5). Câmera, colisão, velocidade e pulo acompanham a escala. O upload preserva a resolução original até 1024 px, com mipmaps no sprite.
- **Personagem controlável por padrão**: ao criar a sala, o editor abre em terceira pessoa controlando o personagem, com o painel e o HUD visíveis. O botão **câmera livre** no rodapé volta para a câmera de edição; ele vira **controlar ped** para retornar. WASD, Shift, Espaço, arrasto e scroll funcionam nos dois modos de teste.
- **Sala de espera**: quem entra como convidado vê o código, o admin e a lista de jogadores, mas só recebe o mundo quando a partida começa.
- **Começo controlado**: o admin monta o cenário, compartilha o link e inicia quando quiser. O mundo (cena + modelos) é enviado na hora do start.
- **Entrada no meio da partida**: se alguém abrir o link depois do start, recebe o mundo e entra direto no jogo.
- **Editor de mundos**: cenário aberto com chão, grade, marcador de origem, primitivas, transformações e histórico.
- **Diagnóstico de colisões**: em **Atmosfera → Exibição → Colisões**, o editor mostra em ciano a malha exata usada pela BVH, com contagem de triângulos/malhas e atualização automática quando você move ou escala o modelo.
- **Passagens abertas**: portas, janelas, vidros e materiais transparentes não entram na colisão — no diagnóstico eles aparecem em **rosa**; o ciano é o que realmente bloqueia. Isso evita portas “trancadas” por uma folha de porta ou vidro invisível.
- **Abrir passagem na colisão**: com **Colisões** ligado, use **abrir passagem** e clique nas linhas ciano que fecham o vão. O trecho é removido da colisão (paredes/portas) e o corte fica salvo no mundo, no export e na sala; pisos e degraus são preservados. **Limpar cortes** desfaz.
- **Colisão só onde tem textura**: opção no diagnóstico que ignora malhas sem mapa/UV de textura. Elas aparecem em rosa e deixam de bloquear. Funciona para fillers e geometria sem textura; se o modelo tem mapa em todas as paredes (como a Warden), essa opção não muda a colisão — aí use o corte por clique.
- **Importar modelos 3D** por botão, seletor, `.zip` ou arrastando para o mundo, **com texturas externas associadas automaticamente** (FBX, OBJ+MTL e glTF).
- **Ambiente vivo**: hora do dia contínua (0–24h) com sol, luar, estrelas e cores do céu; clima **limpo, nublado, chuva, tempestade, neve e névoa**, com relâmpagos, neve acumulada e chão molhado.
- **Multiplayer em terceira pessoa**: todos — inclusive o admin — andam, correm e pulam pelo mapa, com colisão contra a **geometria real** do cenário (paredes, vãos, degraus e pisos elevados) e posições sincronizadas em tempo real.
- **Física do personagem com Rapier**: a malha do cenário vira um collider trimesh e o jogador usa o *kinematic character controller* com **autostep**, **snap-to-ground** e deslizamento — o mesmo controlador no editor e na partida.
- **Pintura do chão**: a ferramenta **chão** pinta pincéis de **grama, rua, ladrilho, terra, pedra, areia, rio e apagar**, em formato **redondo ou quadrado**. Tem tamanho, **maciez** (esmaecimento só nas pontas, centro opaco), desfazer e limpar. A pintura usa **tiles infinitos** — dá para pintar a qualquer distância — e **aplicar no mundo todo** define o terreno base do mundo inteiro. Tudo é salvo no mundo, exportado e enviado aos convidados.
- **Salvamento e compartilhamento**: o mundo do admin fica salvo no navegador e pode ser exportado/importado como um `.caixa.json` com os modelos embutidos.

### Multiplayer

1. Na entrada, coloque seu **nick** e envie o **PNG do seu personagem**. A imagem é redimensionada para manter todos na mesma altura.
2. Para entrar em uma sala, informe o **código de 4 caracteres** e clique em **entrar**. Se recebeu um link, o código já vem preenchido.
3. Para ser **admin**, clique em **criar sala**. O app abre o editor com a barra da sala; monte o mundo, importe modelos, ajuste clima e horário. Seu PNG aparece no editor como personagem estático.
4. Copie o **link da sala** pela barra ou pelo cartão de espera e mande para os amigos.
5. Quando estiver pronto, clique em **começar partida**. O mundo é enviado aos convidados e todos entram no jogo — o admin também joga.
6. **WASD** anda, **Shift** corre, **Espaço** pula, arraste para olhar e use o scroll para aproximar.

A sala aceita até **12 jogadores**. O código de 4 letras é a chave de acesso. Quem entra depois do início também recebe o mundo e aparece no mapa. Ao encerrar a partida ou fechar a sala, todos voltam para a entrada; o mundo do admin continua salvo e reabre na próxima sala, e o convidado recupera o próprio mundo.

Os personagens são as imagens PNG enviadas por cada jogador. Todos usam a mesma altura-base; o admin pode alterar o tamanho visual de cada um durante a partida. Não há animação de caminhada.

### Editor de mundos

**O editor é uma ferramenta do admin da sala.** Ele não aparece na entrada do app: crie uma sala primeiro.

1. Crie a sala na entrada. O editor abre com a barra da sala no topo.
2. Arraste um `.glb` para a cena ou clique em **importar modelo**.
3. Selecione um objeto e use **W / E / R** (ou a barra inferior) para mover, girar e escalar. Ajuste posição, rotação e escala no inspetor.
4. Escolha a **hora** e o **clima** no painel da direita; sol, sombras, névoa, partículas e chão reagem juntos.
5. Para investigar a colisão do cenário, ligue **Colisões** em **Exibição**. Ciano é a geometria que bloqueia; rosa são portas/janelas/vidros/transparentes tratados como passagem. O painel mostra quantos triângulos/malhas entraram.
6. Se uma parede ciano estiver fechando uma porta, clique em **abrir passagem** e depois na linha ciano. O corte remove aquele trecho e é salvo no mundo. **Limpar cortes** desfaz. A opção **colisão só onde tem textura** remove malhas sem mapa/UV de uma vez; modelos com textura em tudo precisam do corte manual.
7. Ao criar a sala, o personagem já está controlável em terceira pessoa. Use o botão **câmera livre** no rodapé para editar com a câmera orbital; **Esc** também volta. O botão vira **controlar ped** para retornar.
8. Para o chão, clique em **chão** no rodapé. Arraste com o botão esquerdo para pintar a qualquer distância, **botão direito** orbita e **scroll** dá zoom. Escolha o pincel (incluindo **rio**), o formato, o tamanho e a **maciez** (só as pontas esmaecem; o centro fica opaco). **aplicar no mundo todo** define o terreno base do mundo inteiro; com o pincel **apagar** ele volta ao chão padrão. **desfazer** e **limpar** ficam no painel.
9. Clique em **começar partida** quando quiser publicar o cenário. O mundo é fotografado nesse momento e enviado aos convidados.
6. Ao fechar a sala, você volta à entrada. Para editar de novo, crie outra sala — o mundo salvo é reaberto automaticamente.

O salvamento é automático enquanto você edita. Use **⋯ → Exportar cena…** para levar o mundo a outro navegador.

## Rodando

Requisitos: **Node.js 20.19+** e um navegador com **WebGL 2**.

```bash
npm install
npm run dev
```

O comando sobe o app **e** o servidor de salas juntos, na mesma porta. Abra o endereço mostrado pelo Vite (por padrão, `http://127.0.0.1:5173`). O app abre na entrada; o editor pertence à sala do admin.

Para a versão de produção:

```bash
npm run serve
```

Isso gera o `dist/` e sobe o servidor HTTP + WebSocket em `http://localhost:3000` (ou `PORT` definido no ambiente). Alternativamente: `npm run build` e depois `npm run start`.

### Jogando com outras pessoas

- **Mesma rede local**: o Vite escuta em `0.0.0.0`. Use o endereço *Network* que ele imprime no terminal (`http://SEU-IP-LAN:5173`). Na versão de produção, o servidor também imprime os endereços de rede.
- **Internet**: publique a pasta `dist/` junto do processo `server/start.mjs` em um host Node acessível (ou use um túnel/port forwarding). O WebSocket usa o mesmo host, em `/ws`.
- **Firewall**: libere a porta usada (5173 no dev, 3000 no `npm run serve`) para os outros dispositivos da rede.

> O servidor de salas roda em memória. Se ele reiniciar, as salas abertas caem. Não há contas, autenticação nem moderação: trate o código da sala como a chave de acesso e não exponha o servidor publicamente sem uma camada de proteção.

## Atalhos

### Editor (admin da sala)

| Ação | Atalho |
| --- | --- |
| Mover / girar / escalar | `W` / `E` / `R` |
| Focar no objeto selecionado | `F` |
| Enquadrar o mundo inteiro | `H` |
| Duplicar objeto | `Ctrl` + `D` |
| Excluir objeto | `Delete` |
| Desfazer / refazer | `Ctrl` + `Z` / `Ctrl` + `Shift` + `Z` |
| Salvar agora | `Ctrl` + `S` |
| Ligar/desligar ímã de grade | `G` |
| Cancelar seleção | `Esc` |

### Jogo

| Ação | Tecla |
| --- | --- |
| Andar | `W` `A` `S` `D` ou setas |
| Correr | `Shift` |
| Pular | `Espaço` |
| Olhar | arrastar na tela |
| Zoom | scroll |
| Sair da partida | botão **sair** |

No celular aparecem joystick virtual, botão de pulo e arrasto para olhar. A entrada, a barra da sala e a espera também têm layout mobile.

## Formatos aceitos

| Formato | Observação |
| --- | --- |
| **GLB** | Recomendado. Texturas embutidas e **compressão Draco** são suportadas. |
| **glTF** | Arquivos `.bin` e imagens externas podem ser importados junto do `.gltf`. |
| **OBJ** | Materiais `.mtl` e texturas externas são associados automaticamente. |
| **FBX** | Texturas externas (PNG/JPG) são associadas automaticamente. |
| **STL / PLY** | Carregados com material neutro (PLY preserva cores por vértice quando existem). |
| **ZIP** | O pacote é extraído no navegador; o modelo e as texturas são importados juntos. |

### Texturas externas

O importer procura as texturas pelo **nome e caminho** dos arquivos que entram junto do modelo. Se o FBX aponta para `textures/Dragon_Bump_Col.jpg` e você importou `Dragon_Bump_Col2.jpg`, ele também tenta a variação próxima e avisa caso alguma textura não seja encontrada.

1. **Arraste o `.zip` do pacote direto para o editor**. Ele é extraído no navegador e o modelo + texturas entram juntos. `.rar` ainda precisa ser extraído antes.
2. Se preferir, extraia e arraste o modelo **junto da pasta de texturas** — ou selecione o modelo e as imagens no seletor de arquivos.
3. Formatos de imagem aceitos: **PNG, JPG/JPEG, WebP e BMP**. Também são lidos `.mtl` (OBJ) e `.bin` (glTF).
4. As texturas ficam guardadas junto do modelo no navegador e vão junto na exportação, no salvamento e na sala multiplayer.

> Pacotes como o *Abandoned Warden House* trazem `modelo.gltf` **e** `modelo_Textured.gltf`. O importador prefere automaticamente a variante `_Textured` quando as duas estão no mesmo ZIP; a versão sem esse sufixo não tem imagens por design.
>
> Alguns glTF exportados do Sketchfab guardam o nome do material nos nós, mas deixam todas as primitivas apontando para os mesmos 1–2 materiais. O importador detecta esse padrão e remapeia os materiais pelos nomes dos nós antes de carregar o modelo.

Cada modelo é normalizado ao entrar no mundo: centralizado, apoiado no chão e ajustado para no máximo **3 unidades** no maior eixo. Depois use o gizmo ou o inspetor para dar a escala desejada.

> Modelos animados são carregados na pose estática. KTX2/Basis, TGA e texturas externas em outros formatos não são decodificados.

## Como o mundo é salvo

- No editor, a cena fica no `localStorage` e os arquivos dos modelos no **IndexedDB**. Texturas, `.mtl` e `.bin` importados junto do modelo ficam guardados no mesmo registro.
- **Exportar cena** gera um JSON com os modelos e seus arquivos de apoio em base64; **Abrir cena** restaura tudo em outro navegador.
- Ao clicar em **começar partida**, o admin envia uma cópia do mundo (cena + modelos + texturas) ao servidor, que a guarda e a repassa aos convidados — inclusive quem entrar depois do start. O limite por sala é de ~90 MB.
- O mundo do admin não é alterado pela partida. O convidado carrega o mundo da sala temporariamente e recupera o próprio mundo ao sair; o salvamento automático fica suspenso durante a espera e a partida.
- O PNG de cada jogador fica no cadastro da sala (não no `WorldData`); a escala individual fica no jogador e é sincronizada pelo servidor.
- Ao fechar a sala, o mundo do admin continua salvo localmente. Na próxima sala criada por ele, o editor reabre com esse mundo.

## Engenharia

Construído com **Three.js** e **Vite + TypeScript** no cliente, e **Node.js + ws** no servidor de salas. Sem framework de UI.

```
src/
  main.ts            entrada
  App.ts             orquestra cena, editor, salas, espera, partida e persistência
  Environment.ts     céu, luzes, chão, névoa, ciclo do dia e clima
  Sky.ts             shader procedural de céu, nuvens, estrelas, sol e lua
  Weather.ts         clima, chuva, neve, relâmpagos e chão molhado
  Editor.ts          seleção, gizmo, primitivas, lista de objetos e histórico
  Importer.ts        loaders, texturas externas e normalização de modelos
  ImportArchive.ts   extração de .zip e escolha da variante texturizada
  UI.ts              painéis do editor, inspetor, menus, modais e toasts
  play/
    Lobby.ts         entrada: nick, upload do PNG, criar e entrar em salas
    RoomUI.ts        barra do admin e sala de espera dos convidados
    CollisionWorld.ts    BVH da geometria para diagnóstico e câmera
    RapierCharacter.ts   trimesh + character controller (autostep/snap)
    GroundPaint.ts       canvas 2048², pincéis, formatos e persistência
    MultiplayerSession.ts  rede, câmera, movimento e HUD
    SpritePed.ts     sprite PNG estático, altura 5×, nome e sombra
    NetworkClient.ts cliente WebSocket
    protocol.ts      tipos das mensagens
  AssetStore.ts      modelos no IndexedDB
  WorldStore.ts      cena no localStorage
server/
  rooms.mjs          salas em espera/partida, start, presença e relay de movimento
  start.mjs          servidor estático + WebSocket de produção
```

- O servidor usa WebSocket em `/ws` e mantém a sala em dois estados: **espera** (o admin está editando) e **partida**. Só o admin pode enviar `start`; nesse momento o mundo é validado, guardado e distribuído.
- O cliente envia estado a ~12,5 Hz e interpola os jogadores remotos. A colisão funde as malhas do mundo em uma **BVH** (`three-mesh-bvh`) para diagnóstico e câmera; o jogador é um **character controller do Rapier** contra o trimesh, com autostep e snap. O Rapier é carregado sob demanda, não no bundle inicial.
- O céu, as nuvens e as partículas de chuva/neve são desenhados com shaders próprios. O bundle inicial fica em torno de **240 KB gzip**; Draco, os loaders de OBJ/MTL/STL/FBX/PLY, o extrator de ZIP (~3 KB gzip) e o Rapier (~1,7 MB gzip) são carregados sob demanda.

## Limitações conhecidas

- **O editor é exclusivo do admin e só existe dentro de uma sala.** Não há editor avulso na entrada; para editar, crie uma sala (pode ser sozinho) e feche quando terminar.
- **O mundo é congelado no start.** O admin edita antes; durante a partida não há edição nem mudança de clima em tempo real.
- **Sem host migration**: se o admin sair, a sala fecha; os convidados voltam à entrada e recuperam o próprio mundo. Não há reconexão automática.
- Convidados não editam o cenário; eles aguardam o start. Quem entra depois do início recebe o snapshot, mas não altera o mundo.
- A colisão é a malha real do cenário no Rapier e cobre paredes, degraus e pisos elevados, mas não é física completa: não há colisão entre jogadores, veículos, objetos dinâmicos ou interações. O teto é tratado pelo character controller durante o salto.
- A pintura do chão é uma camada visual plana; não altera altura, colisão ou relevo. A pintura local é feita em tiles de 48×48 (textura 512² por tile), sem limite de distância; **aplicar no mundo todo** usa um terreno base repetido num plano de 20000×20000. Tiles só sobem textura quando são alterados.
- Sem chat, voz, contas, permissões ou moderação. A sala é identificada por um código de 4 caracteres.
- O servidor é em memória e não guarda salas após reiniciar.
- Modelos animados ficam estáticos; não há editor de animação.
- O tamanho individual dos peds é **visual**; a colisão do jogador continua na altura-base de 9 unidades. O admin controla cada tamanho pela lista da partida. O PNG é obrigatório na entrada; imagens grandes são reduzidas, nunca ampliadas.
- A colisão ignora portas/janelas/vidros/transparentes por padrão: essas peças são passagens. Se uma porta precisar bloquear, ela precisa usar outro material/nome.
- Texturas externas precisam ser importadas junto do modelo ou do `.zip`. O navegador abre ZIP; `.rar` precisa ser extraído antes. Formatos exóticos (TGA, KTX2/Basis, PSD) não são decodificados.
- Limpar os dados do navegador apaga o mundo salvo localmente. Exporte a cena para guardar uma cópia.

## Créditos

Three.js (MIT), ws (MIT), fflate (MIT), three-mesh-bvh (MIT) e Rapier (Apache-2.0). O pato da imagem de partida é o *Duck* do [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets), usado apenas na documentação.
