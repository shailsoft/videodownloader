# Animation model

The default is Bryan Lee's AnimeGAN2 **Face Portrait v2**, a portrait-trained
image-to-image network. We use the ONNX export distributed by akhaliq:

- Architecture, model author and examples: https://github.com/bryandlee/animegan2-pytorch
- Upstream implementation license: https://github.com/bryandlee/animegan2-pytorch/blob/main/LICENSE (MIT)
- ONNX artifact: https://huggingface.co/akhaliq/AnimeGANv2-ONNX
- Pinned artifact revision: `980ee341c8a3b45ae59bb10072a4f0383d96811a`
- SHA-256: `1381b17ed988e14a1f3cf8954d88073c0884ff4b70128ebe599f0d6021bca63e`
- Filename: `face_paint_512_v2_0.onnx` (8,594,990 bytes)
- Input/output: float32 NCHW `[1,3,512,512]`, RGB normalized to `[-1,1]`.

`npm run prepare:animation` downloads the artifact, verifies the checksum, and
installs it as `face-paint-v2.onnx`. The binary is intentionally git-ignored.
The application implements its own frame decoding/inference/encoding pipeline;
it does not load remote Python code or rely on another inference application.
The artifact repository does not supply a separate model license; its provenance
is the MIT-licensed upstream project. Other AnimeGAN checkpoints (including the
original AnimeGANv3 repository) have different terms and are not bundled here.

Upstream license notice (Bryan Lee's implementation):

MIT License

Copyright (c) 2021 Bryan Lee

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
