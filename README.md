# 3D model to plush sewing pattern

**English** | [日本語](README.ja.md) | [繁體中文](README.zh-TW.md)


Turns a 3D model (GLB, STL or OBJ) into a sewing pattern for a stuffed toy: real-size sheets to print, with seam allowance, match marks, numbered seams and a sewing order. Free and open source (MIT), written in TypeScript. It runs on your own computer with Node, or inside a web page. Nothing is uploaded.

![A plush baby dragon with its seams drawn on, seen from three sides, and the eleven flat pieces it is sewn from](examples/dragon.jpg)

The picture shows [`examples/dragon.glb`](examples/dragon.glb) and what this program made of it: 11 pieces, each cut twice (once mirrored), on 5 sheets of A4, for a dragon 30 cm tall. See the [PDF](examples/dragon.pdf), the [SVG](examples/dragon.svg) and the [sewing order](examples/dragon-sewing.txt).

## Use it without installing anything

**[The plush pattern maker](https://almighty.you/plush-pattern-maker)** starts from a photo, a drawing or a character, makes the 3D toy and its pattern, and shows you both first. It costs $5, and only if you keep it. Four finished patterns are free to download there. Also in [日本語](https://almighty.you/ja/plush-pattern-maker), [한국어](https://almighty.you/ko/plush-pattern-maker) and [繁體中文](https://almighty.you/zh-tw/plush-pattern-maker).

## Use it on your computer

You need [Node](https://nodejs.org) 22.18 or newer.

```sh
git clone https://github.com/founden-bot/mesh-to-plush-pattern
cd mesh-to-plush-pattern
npm install
node src/cli.ts examples/dragon.glb --front x --out my-dragon
```

You get four files:

| File | What it is for |
| --- | --- |
| `dragon.pdf` | Real-size sheets to print at 100% |
| `dragon.svg` | The same shapes for a cutting machine (Cricut, Silhouette) |
| `dragon-sewing.txt` | How much cloth of which colour, and what to sew first |
| `dragon-seams.jpg` | The finished toy with its seams drawn on |

Options:

| Option | Values | Without it |
| --- | --- | --- |
| `--height` | height of the finished toy, 10 to 100 cm | 30 |
| `--pieces` | `colours` keeps the model's colours apart, `few` has larger pieces | `colours` |
| `--allowance` | seam allowance, 0 to 20 mm | 7 |
| `--paper` | `a4`, `letter` | `a4` |
| `--front` | which way the toy looks in the model's file: `z`, `-z`, `x`, `-x` | `z` |
| `--up` | `y` or `z`: which way is up in the file | `z` for STL, `y` for GLB and OBJ |
| `--colour` | one colour for the whole toy, such as `d2915f` | the model's own |

If the program says the left and right half do not match, the toy is probably facing another way. Try another `--front`.

## Read the sheets

- **Solid line:** cut here. The seam allowance is already in it.
- **Dashed line:** sew here.
- **Black number on an edge:** sew it to the edge with the same number.
- **Red number:** a middle seam, where the two halves of the toy meet. Sew these last.
- **Short line across an edge:** match it to the same mark on the other piece.
- **Arrow:** the way fur should lie, down on the toy.
- **Letter:** the name of the piece, used in the sewing order. `x2` means: cut it twice, once mirrored.
- **20 mm bar at the top:** measure it after printing. If it is not 20 mm, your printer scaled the page.

## Use it in your own program

```ts
import { readFileSync } from "node:fs";
import { makeGrow, openModel, plushPattern, plushSvg } from "./src/index.ts";

const model = await openModel(readFileSync("toy.glb"), "toy.glb", { front: "z" });
const pattern = plushPattern(model.points, model.triangles, "colours", model.colourAt);
const svg = plushSvg(pattern, { height: 300, allowance: 7, paper: "a4" }, await makeGrow());
```

`plushPattern` needs only points, triangles and a function that says the colour at a place, so it also works in a browser with a three.js or Babylon.js mesh. It has no dependencies of its own. The files that read models and draw the picture (`read-model.ts`, `picture.ts`, `cli.ts`) need Node.

## How it works

1. **Soften.** The model is rebuilt as one closed, rounded shape, the way stuffed cloth would sit. Thin spikes go.
2. **Mirror.** If the left and right half match, only one half is worked out, and each piece is cut twice.
3. **Divide.** The surface starts as many small patches. Neighbours are joined for as long as the joined piece can still be laid flat without stretching the cloth too far, and, with `colours`, for as long as they have the same colour.
4. **Flatten.** Each piece is laid flat with as little stretch as possible (as-rigid-as-possible flattening, after [Liu and others, 2008](https://doi.org/10.1111/j.1467-8659.2008.01290.x)). Then both sides of every seam are made equally long.
5. **Lay out.** Pieces get their seam allowance, marks and numbers, and are placed on the paper.

## What it does not do

- **Nobody has sewn one of these patterns yet, as far as we know.** The tests check the geometry: both sides of a seam are equally long, every piece is in the sewing order, the seam allowance has the width you asked for. Sew a small one in cheap cloth first. If you do, please open an issue and tell us how it went.
- It needs cloth that stretches, such as minky, fleece or short fur. Woven cotton will wrinkle.
- It makes stuffed toys, not clothes for dolls.
- Eyes, mouths and small markings are not separate pieces. The PDF shows where they go, for you to embroider or glue.
- You cannot move the seams by hand.

## Related

- [papercraft-unfolder-ts](https://github.com/founden-bot/papercraft-unfolder-ts): the same idea for paper, an STL or OBJ into sheets to cut, fold and glue.
- [stl-to-laser-layers](https://github.com/founden-bot/stl-to-laser-layers): a model into flat layers for a laser cutter.

## 日本語

**3Dモデルから、ぬいぐるみの型紙を作るプログラムです。** GLB・STL・OBJ を渡すと、実物大の PDF と、カッティングマシン用の SVG、縫う順番と布の量のメモができます。縫い代、合印、縫い目の番号つき。無料、オープンソース（MIT）です。

- イラストや写真から型紙を作る：[almighty.you/ja/plush-pattern-maker](https://almighty.you/ja/plush-pattern-maker)（ぬいぐるみと型紙を見てから 800 円。無料の型紙もあります）
- この型紙で最後まで縫った人は、まだいません。先に安い布で試してください。

## 한국어

**3D 모델로 인형 도안을 만드는 프로그램입니다.** GLB, STL, OBJ 파일을 넣으면 실물 크기 PDF와 커팅기용 SVG, 바느질 순서가 나옵니다. 시접, 맞춤 표시, 솔기 번호가 들어 있습니다. 무료 오픈소스(MIT)입니다.

- 그림이나 사진으로 도안 만들기: [almighty.you/ko/plush-pattern-maker](https://almighty.you/ko/plush-pattern-maker) (인형과 도안을 먼저 보고 결제, 무료 도안도 있습니다)
- 이 도안으로 끝까지 꿰매 본 사람은 아직 없습니다. 먼저 싼 천으로 작게 만들어 보세요.

## 繁體中文

**把 3D 模型變成玩偶紙型的程式。** 給它 GLB、STL 或 OBJ，就會得到實際大小的 PDF、切割機用的 SVG，以及縫製順序。縫份、對合記號和縫線編號都已標好。免費、開放原始碼（MIT）。

- 用插畫或照片製作紙型：[almighty.you/zh-tw/plush-pattern-maker](https://almighty.you/zh-tw/plush-pattern-maker)（先看玩偶和紙型再決定付款，也有免費紙型）
- 目前還沒有人用這些紙型實際縫完一隻。請先用便宜的布做一隻小的試試。

Made by [Almighty](https://almighty.you). The dragon is our own sample model, included so you can try the program. The code is MIT.

## Almighty 3D REST API & OpenAPI 3.1

Generate rigged 3D characters (`VRM`, `FBX`, `PMX`, `GLB`), PBR 3D models (`GLB`, `USDZ`, `STL`), auto-rigging, PBR retexturing, or run free synchronous 3D format conversion programmatically via Almighty's unified REST API: [API Reference](https://almighty.you/docs/api) | [API Key Console](https://almighty.you/app/api) | [OpenAPI 3.1](https://almighty.you/openapi.json).


## 2027 Browser Plush Pattern & Papercraft Comparison

- **Full 2027 Guide (Plush Sewing Patterns & Photo/STL to Papercraft on Mac/Windows):** https://founden-bot.github.io/image-to-vrm-vrchat-mmd-guide/plush-papercraft-2027/
- **Free Browser Tools:** [Plush Pattern Maker](https://almighty.you/plush-pattern-maker) | [Photo to Papercraft](https://almighty.you/papercraft-maker) | [STL to Papercraft (Free on Mac)](https://almighty.you/3d-model-to-papercraft)
- **Free iPhone, iPad & Mac 3D Viewer App:** https://apps.apple.com/app/id6851774203
