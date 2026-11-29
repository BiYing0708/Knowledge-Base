> ## Documentation Index
> Fetch the complete documentation index at: https://docs.bailian.console.aliyun.com/llms.txt
> Use this file to discover all available pages before exploring further.

# Multimodal embedding API

> Multimodal embedding models convert text, images, and videos into embeddings in a shared semantic space to enable cross-modal retrieval, content classification, and similarity search.

<meta property="og:title" content="Multimodal embedding API" />

## Core capabilities <span id="a6c4aedaf8fee" />

- <strong>Cross-modal retrieval</strong>: Perform semantic searches across different content types, such as text-to-image, image-to-video, or image-to-image.
- <strong>Semantic similarity</strong>: Measure the semantic similarity between different content types in a unified embedding space.
- <strong>Content classification and clustering</strong>: Group, label, and cluster content based on semantic embeddings.

> <strong>Key feature</strong>: Embeddings for all modalities (text, images, and video) share the same semantic space, enabling direct cross-modal matching and comparison using methods such as cosine similarity. See [text and multimodal embedding](https://docs.bailian.console.aliyun.com/en/model-studio/embedding) for details on model selection and usage.

## Embedding types <span id="b8c4d9e023wuz" />

The multimodal embedding model supports two methods for generating embeddings:

- <strong>Multimodal independent vectors</strong>: an independent vector is generated for each input (text, image, video, multiple images) in contents. For example, if you input 1 piece of text and 1 image, 2 independent vectors are returned. This is suitable for scenarios that compare different contents item by item, such as image-to-image search and text-to-image search.
- <strong>Multimodal fused vectors</strong>: all inputs in contents are fused into 1 vector to achieve cross-modal comprehensive semantic representation. This is suitable for scenarios that require holistic understanding of multimodal content, such as fusing product images and description text into a unified representation for retrieval. `qwen3-vl-embedding` enables fusion mode by setting `enable_fusion=true`; `tongyi-embedding-vision-plus-2026-03-06` and `tongyi-embedding-vision-flash-2026-03-06` achieve fusion by placing text, image, and video in the same content object. Fused vectors support the following combinations:

  - Text + image fusion
  - Text + video fusion
  - Multiple images + text fusion (multiple image entries passed in)
  - Image + video + text mixed fusion

> `qwen2.5-vl-embedding` supports only fused embeddings, not independent embeddings. `tongyi-embedding-vision-plus` and `tongyi-embedding-vision-flash` support only independent embeddings. `tongyi-embedding-vision-plus-2026-03-06` and `tongyi-embedding-vision-flash-2026-03-06` support both independent embeddings and fused embeddings. You create fused embeddings by placing text, image, and video in the same content object.

For model introductions, selection guidance, and usage instructions, see [Text and multimodal embedding](https://docs.bailian.console.aliyun.com/en/model-studio/embedding).

## Model overview <span id="3ef850b9cfgvv" />

<Tabs>
  <Tab title="China (Beijing)">
    <table style={{ display: "table", tableLayout: "fixed", width: "100%", overflowWrap: "anywhere" }}><colgroup><col style={{ width: "14.3%" }} /><col style={{ width: "14.3%" }} /><col style={{ width: "14.3%" }} /><col style={{ width: "14.3%" }} /><col style={{ width: "14.3%" }} /><col style={{ width: "14.3%" }} /><col style={{ width: "14.2%" }} /></colgroup><thead><tr><th style={{ verticalAlign: "top" }}><p><strong>Model</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Embedding dimensions</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Text length limit</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Image size limit</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Video size limit</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Price (per 1,000 tokens)</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Free quota</strong><a href="https://docs.bailian.console.aliyun.com/en/model-studio/new-free-quota#977b13081ab56">(Note)</a></p></th></tr></thead><tbody><tr><td style={{ verticalAlign: "top" }}><p>qwen3-vl-embedding</p></td><td style={{ verticalAlign: "top" }}><p>2560 (default), 2048, 1536, 1024, 768, 512, 256</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>32,000 Token</p></td><td style={{ verticalAlign: "top" }}><p>Up to <strong>10 MB</strong> per image</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Up to <strong>50 MB</strong> per video file</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Image/Video: CNY 0.0018</p> <p>Text: CNY 0.0007</p></td><td style={{ verticalAlign: "top" }}><p>1 million token</p> <p>This free quota is valid for 90 days from the date of Model Studio activation, model release, or application approval, whichever is later.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>qwen2.5-vl-embedding</p></td><td style={{ verticalAlign: "top" }}><p>2048, 1024 (default), 768, 512</p></td><td style={{ verticalAlign: "top" }}><p>Up to <strong>5 MB</strong> per image</p></td><td style={{ verticalAlign: "top" }}><p>No free quota</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-plus-2026-03-06</p></td><td style={{ verticalAlign: "top" }}><p>1152 (default), 1024, 512, 256, 128, 64</p></td><td style={{ verticalAlign: "top" }} rowSpan={4}><p>1,024 Token</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Recommended: up to <strong>5 MB</strong> per image; maximum: <strong>10 MB.</strong> Supports up to <strong>64</strong> images.</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Up to <strong>50 MB</strong> per video file</p> <p>Video encoding must be H.264 or H.265.</p></td><td style={{ verticalAlign: "top" }}><p>CNY 0.0005</p></td><td style={{ verticalAlign: "top" }}><p>No free quota</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-flash-2026-03-06</p></td><td style={{ verticalAlign: "top" }}><p>768 (default), 512, 256, 128, 64</p></td><td style={{ verticalAlign: "top" }}><p>CNY 0.00015</p></td><td style={{ verticalAlign: "top" }}><p>No free quota</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-plus</p></td><td style={{ verticalAlign: "top" }}><p>1152 (default), 1024, 512, 256, 128, 64</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Up to <strong>3 MB</strong> per image. Supports up to <strong>8</strong> images.</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Up to <strong>10 MB</strong> per video file</p></td><td style={{ verticalAlign: "top" }}><p>CNY 0.0005</p></td><td style={{ verticalAlign: "top" }}><p>1 million token</p> <p>This free quota is valid for 90 days from the date of Model Studio activation, model release, or application approval, whichever is later.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-flash</p></td><td style={{ verticalAlign: "top" }}><p>768 (default), 512, 256, 128, 64</p></td><td style={{ verticalAlign: "top" }}><p>CNY 0.00015</p></td><td style={{ verticalAlign: "top" }}><p>1 million token</p> <p>This free quota is valid for 90 days from the date of Model Studio activation, model release, or application approval, whichever is later.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>multimodal-embedding-v1</p></td><td style={{ verticalAlign: "top" }}><p>1,024</p></td><td style={{ verticalAlign: "top" }}><p>512 Token</p></td><td style={{ verticalAlign: "top" }}><p>Up to <strong>3 MB</strong> per image</p></td><td style={{ verticalAlign: "top" }}><p>Up to <strong>10 MB</strong> per video file</p></td><td style={{ verticalAlign: "top" }}><p>Image/Video: CNY 0.0009</p> <p>Text: CNY 0.0007</p></td><td style={{ verticalAlign: "top" }}><p>No free quota</p></td></tr></tbody></table>
  </Tab>

  <Tab title="Singapore">
    <table style={{ display: "table", tableLayout: "fixed", width: "100%", overflowWrap: "anywhere" }}><colgroup><col style={{ width: "23.796549%" }} /><col style={{ width: "11.080836%" }} /><col style={{ width: "11.625795%" }} /><col style={{ width: "18.80109%" }} /><col style={{ width: "18.80109%" }} /><col style={{ width: "15.894641%" }} /></colgroup><thead><tr><th style={{ verticalAlign: "top" }}><p><strong>Model</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Embedding dimensions</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Text length limit</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Image size limit</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Video size limit</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Price (per 1,000 tokens)</strong></p></th></tr></thead><tbody><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-plus</p></td><td style={{ verticalAlign: "top" }}><p>1152 (default), 1024, 512, 256, 128, 64</p></td><td style={{ verticalAlign: "top" }}><p>1,024 Token</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Up to <strong>8 images</strong>, with each image no larger than <strong>3 MB</strong></p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Up to <strong>10 MB</strong> per video file</p></td><td style={{ verticalAlign: "top" }}><p>CNY 0.0005</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-flash</p></td><td style={{ verticalAlign: "top" }}><p>768 (default), 512, 256, 128, 64</p></td><td style={{ verticalAlign: "top" }}><p>1,024 Token</p></td><td style={{ verticalAlign: "top" }}><p>CNY 0.00015</p></td></tr></tbody></table>
  </Tab>
</Tabs>

### Input formats and usage limits <span id="f1751ee952ly4" />

<table style={{ display: "table", tableLayout: "fixed", width: "100%", overflowWrap: "anywhere" }}>
  <colgroup>
    <col style={{ width: "20.04%" }} />

    <col style={{ width: "20.04%" }} />

    <col style={{ width: "20.04%" }} />

    <col style={{ width: "19.94%" }} />

    <col style={{ width: "19.94%" }} />
  </colgroup>

  <thead>
    <tr>
      <th style={{ verticalAlign: "top" }} colSpan={5}>
        <strong>Fused multimodal models</strong>
      </th>
    </tr>

    <tr>
      <th style={{ verticalAlign: "top" }}>
        <strong>Model</strong>
      </th>

      <th style={{ verticalAlign: "top" }}>
        <strong>Text</strong>
      </th>

      <th style={{ verticalAlign: "top" }}>
        <strong>Image</strong>
      </th>

      <th style={{ verticalAlign: "top" }}>
        <strong>Video</strong>
      </th>

      <th style={{ verticalAlign: "top" }}>
        <strong>Request limit</strong>
      </th>
    </tr>
  </thead>

  <tbody>
    <tr>
      <td style={{ verticalAlign: "top" }}>
        qwen3-vl-embedding
      </td>

      <td style={{ verticalAlign: "top" }}>
        Supports 33 major languages, such as Chinese, English, Japanese, Korean, French, and German.

        <Accordion title="All supported languages">
          Chinese, Japanese, Korean, Indonesian, Vietnamese, Thai, English, French, German, Russian, Portuguese, Spanish, Italian, Swedish, Danish, Czech, Norwegian, Dutch, Finnish, Turkish, Polish, Swahili, Romanian, Serbian, Greek, Kazakh, Uzbek, Cebuano, Arabic, Urdu, Persian, Hindi / Devanagari, and Hebrew.
        </Accordion>
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        JPEG, PNG, WEBP, BMP, TIFF, ICO, DIB, ICNS, and SGI (URL or Base64 supported)
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        MP4, AVI, and MOV (URL only)
      </td>

      <td style={{ verticalAlign: "top" }}>
        A single request can contain up to 20 content elements. This includes a maximum of 10 images and 1 video.
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        qwen2.5-vl-embedding
      </td>

      <td style={{ verticalAlign: "top" }}>
        Supports 11 major languages, such as Chinese, English, Japanese, Korean, French, and German.

        <Accordion title="All supported languages">
          Chinese, English, Japanese, Korean, French, German, Russian, Portuguese, Spanish, Italian, and Indonesian.
        </Accordion>
      </td>

      <td style={{ verticalAlign: "top" }}>
        A single request can contain a maximum of one of each content type: image, text, video, and fused object.
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }} colSpan={5}>
        <strong>Multimodal embedding models</strong>
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>Model</strong>
      </td>

      <td style={{ verticalAlign: "top" }}>
        <strong>Text</strong>
      </td>

      <td style={{ verticalAlign: "top" }}>
        <strong>Image</strong>
      </td>

      <td style={{ verticalAlign: "top" }}>
        <strong>Video</strong>
      </td>

      <td style={{ verticalAlign: "top" }}>
        <strong>Request limit</strong>
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        tongyi-embedding-vision-plus-2026-03-06
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        Supports over 30 major languages, such as Chinese, English, Japanese, and Korean.

        <Accordion title="All supported languages">
          Chinese, Japanese, Korean, Indonesian, Vietnamese, Thai, English, French, German, Russian, Portuguese, Spanish, Italian, Swedish, Danish, Czech, Norwegian, Dutch, Finnish, Turkish, Polish, Swahili, Romanian, Serbian, Greek, Kazakh, Uzbek, Cebuano, Arabic, Urdu, Persian, Hindi / Devanagari, and Hebrew.
        </Accordion>
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        JPEG, PNG, WEBP, BMP, TIFF, ICO, DIB, ICNS, and SGI (URL or Base64 supported)
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        MP4, MPEG, MOV, MPG, WEBM, AVI, FLV, and MKV (URL only)
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        A single request can contain up to 20 content elements in total, with a maximum of 64 images and 8 videos.
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        tongyi-embedding-vision-flash-2026-03-06
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        tongyi-embedding-vision-plus
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        Chinese and English
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        JPG, PNG, and BMP (URL or Base64 supported)
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={3}>
        MP4, MPEG, MOV, MPG, WEBM, AVI, FLV, and MKV (URL only)
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={2}>
        No limit on the number of content elements. The total number of input tokens must not exceed the batch processing limit.
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        tongyi-embedding-vision-flash
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        multimodal-embedding-v1
      </td>

      <td style={{ verticalAlign: "top" }}>
        Chinese and English
      </td>

      <td style={{ verticalAlign: "top" }}>
        JPG, PNG, and BMP (URL or Base64 supported)
      </td>

      <td style={{ verticalAlign: "top" }}>
        A single request is limited to 20 content elements. This limit is shared among a maximum of 1 image, 1 video, and 20 text elements.
      </td>
    </tr>
  </tbody>
</table>

> All models accept text, image, and video inputs, individually or in combination. `tongyi-embedding-vision-plus`, `tongyi-embedding-vision-flash`, `tongyi-embedding-vision-plus-2026-03-06`, and `tongyi-embedding-vision-flash-2026-03-06` models also support `multi_images` for image sequences.

### Model capabilities <span id="mt02a3b4c5d6e" />

<table style={{ display: "table", tableLayout: "fixed", width: "100%", overflowWrap: "anywhere" }}><colgroup><col style={{ width: "20%" }} /><col style={{ width: "20%" }} /><col style={{ width: "20%" }} /><col style={{ width: "20%" }} /><col style={{ width: "20%" }} /></colgroup><tbody><tr><td style={{ verticalAlign: "top" }}><p><strong>Model</strong></p></td><td style={{ verticalAlign: "top" }}><p><strong>Default dimension</strong></p></td><td style={{ verticalAlign: "top" }}><p><strong>Vector type</strong></p></td><td style={{ verticalAlign: "top" }}><p><strong>Supported inputs</strong></p></td><td style={{ verticalAlign: "top" }}><p><strong>Description</strong></p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>qwen3-vl-embedding</p></td><td style={{ verticalAlign: "top" }}><p>2560</p></td><td style={{ verticalAlign: "top" }}><p>Independent / Fusion</p></td><td style={{ verticalAlign: "top" }}><p>text, image, video, multiple images</p></td><td style={{ verticalAlign: "top" }}><p>Fusion mode, enabled with the <code>enable\_fusion</code> parameter, combines multimodal inputs into a single vector.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>qwen2.5-vl-embedding</p></td><td style={{ verticalAlign: "top" }}><p>1024</p></td><td style={{ verticalAlign: "top" }}><p>Fusion only</p></td><td style={{ verticalAlign: "top" }}><p>text、image、video</p></td><td style={{ verticalAlign: "top" }}><p>Always returns a single fused vector. Independent vectors and multi-image inputs are not supported.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-plus-2026-03-06</p></td><td style={{ verticalAlign: "top" }}><p>1152</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Independent / Fusion</p></td><td style={{ verticalAlign: "top" }} rowSpan={4}><p>text、image、video、multi\_images</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Based on the Qwen3 foundation model. Supports multiple resolutions, 30+ languages, and fused vectors.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-flash-2026-03-06</p></td><td style={{ verticalAlign: "top" }}><p>768</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-plus</p></td><td style={{ verticalAlign: "top" }}><p>1152</p></td><td style={{ verticalAlign: "top" }} rowSpan={3}><p>Independent only</p></td><td style={{ verticalAlign: "top" }} rowSpan={2}><p>Supports the multi\_images multi-image sequence (up to 8 images)</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>tongyi-embedding-vision-flash</p></td><td style={{ verticalAlign: "top" }}><p>768</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p>multimodal-embedding-v1</p></td><td style={{ verticalAlign: "top" }}><p>1024</p></td><td style={{ verticalAlign: "top" }}><p>text、image、video</p></td><td style={{ verticalAlign: "top" }}><p>The vector dimension is fixed at 1,024 and cannot be configured.</p></td></tr></tbody></table>

## Prerequisites <span id="f8fe5c677bv6q" />

[Obtain an API key](https://docs.bailian.console.aliyun.com/en/model-studio/get-api-key) and [export the API key as an environment variable](https://docs.bailian.console.aliyun.com/en/model-studio/configure-api-key-through-environment-variables). If you use an SDK to make calls, [install the DashScope SDK](https://docs.bailian.console.aliyun.com/en/model-studio/install-sdk).

## HTTP call <span id="7f18c3fe662s1" />

`POST https://dashscope.aliyuncs.com/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding`

<table style={{ display: "table", tableLayout: "fixed", width: "100%", overflowWrap: "anywhere" }}>
  <colgroup>
    <col style={{ width: "54.58%" }} />

    <col style={{ width: "45.42%" }} />
  </colgroup>

  <tbody>
    <tr>
      <td style={{ verticalAlign: "top" }}>
        ### Request <span id="5043fa882c26r" />
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={7}>
        <Tabs>
          <Tab title="Multimodal independent embedding">
            > The following example uses the `tongyi-embedding-vision-plus` model to generate an independent embedding for each input. You can replace the model name with another supported model. The `multi_images` type is supported only by `tongyi-embedding-vision-plus` and `tongyi-embedding-vision-flash`. The `qwen3-vl-embedding` model also supports a fused embedding mode, which you can enable by setting `enable_fusion=true`. For details, see the "Multimodal fused embedding" tab.

            ```bash
            curl --silent --location --request POST 'https://dashscope.aliyuncs.com/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding' \
                --header "Authorization: Bearer $DASHSCOPE_API_KEY" \
                --header 'Content-Type: application/json' \
                --data '{
                    "model": "tongyi-embedding-vision-plus",
                    "input": {
                        "contents": [
                            {"text": "多模态向量模型"},
                            {"image": "https://img.alicdn.com/imgextra/i3/O1CN01rdstgY1uiZWt8gqSL_!!6000000006071-0-tps-1970-356.jpg"},
                            {"video": "https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250107/lbcemt/new+video.mp4"},
                            {"multi_images": [
                                "https://img.alicdn.com/imgextra/i2/O1CN019eO00F1HDdlU4Syj5_!!6000000000724-2-tps-2476-1158.png",
                                "https://img.alicdn.com/imgextra/i2/O1CN01dSYhpw1nSoamp31CD_!!6000000005089-2-tps-1765-1639.png"
                                ]
                              }
                        ]
                    }
                }'
            ```
          </Tab>

          <Tab title="Multimodal fused embedding">
            > The `qwen3-vl-embedding` model supports fused embedding generation. Set `enable_fusion=true` to combine all inputs into a single embedding. This supports various combinations, such as text and image, text and video, multiple images and text, or a mix of image, video, and text. The following example shows a fusion of multiple images, a video, and text.

            ```bash
            curl --location 'https://dashscope.aliyuncs.com/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding' \
                --header "Authorization: Bearer $DASHSCOPE_API_KEY" \
                --header 'Content-Type: application/json' \
                --data '{
                    "model": "qwen3-vl-embedding",
                    "input": {
                        "contents": [
                            {"text": "商品描述文本"},
                            {"image": "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png"},
                            {"image": "https://img.alicdn.com/imgextra/i3/O1CN01rdstgY1uiZWt8gqSL_!!6000000006071-0-tps-1970-356.jpg"},
                            {"video": "https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250107/lbcemt/new+video.mp4"}
                        ]
                    },
                    "parameters": {
                        "enable_fusion": true
                    }
                }'
            ```
          </Tab>

          <Tab title="2026-03-06 snapshot example">
            > The `tongyi-embedding-vision-plus-2026-03-06` and `tongyi-embedding-vision-flash-2026-03-06` models are new versions built on the Qwen3 foundation. They support the `res_level` (multi-resolution) and `max_video_frames` (video frame count) parameters, and can generate both independent and fused embeddings.

            ```bash
            curl --silent --location --request POST 'https://dashscope.aliyuncs.com/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding' \
                --header "Authorization: Bearer $DASHSCOPE_API_KEY" \
                --header 'Content-Type: application/json' \
                --data '{
                    "model": "tongyi-embedding-vision-plus-2026-03-06",
                    "input": {
                        "contents": [
                            {"text": "这是1个视觉多模态表征模型"},
                            {"image": "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png"},
                            {"video": "https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250107/lbcemt/new+video.mp4"},
                            {"multi_images": [
                                "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png",
                                "https://img.alicdn.com/imgextra/i3/O1CN01rdstgY1uiZWt8gqSL_!!6000000006071-0-tps-1970-356.jpg"
                            ]}
                        ]
                    },
                    "parameters": {
                        "dimension": 1152,
                        "res_level": 1,
                        "max_video_frames": 64
                    }
                }'
            ```

            The following example shows how to use the 2026-03-06 version to generate a <strong>fused embedding</strong>. By placing text, image, and video in the same content object, the model combines all inputs into a single embedding of type `fused`.

            ```bash
            curl --silent --location --request POST 'https://dashscope.aliyuncs.com/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding' \
                --header "Authorization: Bearer $DASHSCOPE_API_KEY" \
                --header 'Content-Type: application/json' \
                --data '{
                    "model": "tongyi-embedding-vision-plus-2026-03-06",
                    "input": {
                        "contents": [
                            {
                                "text": "这是1个视觉多模态表征模型",
                                "image": "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png",
                                "video": "https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250107/lbcemt/new+video.mp4"
                            }
                        ]
                    },
                    "parameters": {
                        "dimension": 1152
                    }
                }'
            ```
          </Tab>
        </Tabs>
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        #### Request headers <span id="2319e756381fd" />
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>Content-Type</strong> `string` <strong>(Required)</strong>

        The content type of the request. Must be `application/json`.
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>Authorization</strong> `string` <strong>(Required)</strong>

        Authenticates the request with a Model Studio API key. Example: Bearer sk-xxxx.
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        #### Request body <span id="66a778d4fbfub" />
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>model</strong> `string`<strong>(required)</strong>

        The model name. Select a model from the [Model overview](https://docs.bailian.console.aliyun.com/en/model-studio/multimodal-embedding-api-reference#3ef850b9cfgvv).
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>input</strong> `object`<strong>(required)</strong>

        The input content.

        <Accordion title="Properties" defaultOpen>
          contents`array`<strong> (required)</strong>

          The list of contents to process. Each element is a dictionary or string that specifies the type and value of the content. The format is \{"modal type": "input string or image/video url"}. Four modal types are supported: `text`, `image`, `video`, and `multi_images`.

          > `qwen3-vl-embedding` supports both fused vector and independent vector generation. On top of multimodal independent vectors, a bool field `enable_fusion` is added; when `enable_fusion=true`, fused vectors are returned. `qwen2.5-vl-embedding` supports only fused vectors and does not support independent vectors. `tongyi-embedding-vision-plus-2026-03-06` and `tongyi-embedding-vision-flash-2026-03-06` support both independent vectors and fused vectors; fused vectors are generated by placing text, image, and video in the same content object (the enable\_fusion parameter is not used).

          - Text: The key is `text`, and the value is a string. You can also pass the string directly without a dictionary.
          - Image: Use the `image` key. The value can be a public URL or a Base64-encoded Data URI. The Base64 format is `data:image/{format};base64,{data}`, where `{format}` is the image format, such as `jpeg` or `png`, and `{data}` is the Base64-encoded string.
          - Multiple images: This type is supported only by the `tongyi-embedding-vision-plus`, `tongyi-embedding-vision-flash`, `tongyi-embedding-vision-plus-2026-03-06`, and `tongyi-embedding-vision-flash-2026-03-06` models. The key is `multi_images`, and the value is a list of images. Each item in the list is an image that must follow the format described above.
          - Video: The key is `video`. The value must be a publicly accessible URL.
        </Accordion>

        <strong>parameters</strong> `object` (optional)

        Embedding processing parameters. For HTTP calls, you must wrap these parameters in the parameters object. For SDK calls, you can use these parameters directly.

        <Accordion title="Properties" defaultOpen>
          <strong>output\_type</strong> `string` (optional)

          The format for the output embedding representation. Currently, only dense is supported. Other values are ignored without an error, and dense is returned.

          <strong>dimension</strong> `integer` (optional)

          The output embedding dimension. Supported values vary by model:

          - `qwen3-vl-embedding`: Supports 2560, 2048, 1536, 1024, 768, 512, and 256. The default is 2560.
          - `qwen2.5-vl-embedding`: Supports 2048, 1024, 768, and 512. The default is 1024.
          - `tongyi-embedding-vision-plus`: Supports 64, 128, 256, 512, 1024, and 1152. The default is 1152.
          - `tongyi-embedding-vision-flash`: Supports 64, 128, 256, 512, and 768. The default is 768.
          - `tongyi-embedding-vision-plus-2026-03-06`: Supports 64, 128, 256, 512, 1024, and 1152. The default is 1152.
          - `tongyi-embedding-vision-flash-2026-03-06`: Supports 64, 128, 256, 512, and 768. The default is 768.
          - `multimodal-embedding-v1`: Does not support this parameter. Returns a fixed 1024-dimension embedding.

          <strong>fps</strong> `float` (optional)

          The video frame sampling rate. A smaller value extracts fewer frames. The valid range is \[0, 1], and the default is 1.0. Values outside this range do not cause an error.

          <strong>instruct</strong> `string` (optional)

          A custom task description to help the model understand the query's intent. English instructions are recommended and can improve performance by 1% to 5%.

          <strong>enable\_fusion</strong> `bool` (optional)

          Specifies whether to generate a fused embedding. This parameter is supported only by the `qwen3-vl-embedding` model. When set to `true`, all multimodal content in the contents array is fused into a single embedding. The default value is `false`, which generates an independent embedding for each modality. Fused embeddings support combinations such as text and image, text and video, multiple images and text (by passing multiple image items), and a mix of image, video, and text. This is suitable for retrieval scenarios that require a comprehensive understanding of multimodal content.

          > The `tongyi-embedding-vision-plus-2026-03-06` and `tongyi-embedding-vision-flash-2026-03-06` models do not use this parameter. Instead, they generate a fused embedding by placing text, image, and video in the same content object.

          <strong>res\_level</strong> `integer` (optional)

          Specifies the input resolution level. You can set this to 0, 1, 2, or 3, which correspond to single-image token costs of 127, 402, 578, and 1,026, respectively. The default value is 1 (402 tokens). This parameter is supported only by the `tongyi-embedding-vision-plus-2026-03-06` and `tongyi-embedding-vision-flash-2026-03-06` models. For use cases sensitive to image resolution, such as IPC, autonomous driving, or visual text recognition, a high resolution (res\_level=3) can improve performance by 5% to 10%.

          <strong>max\_video\_frames</strong> `integer` (optional)

          Controls the maximum number of frames sampled from a video. The value cannot exceed 64. The default value is 8. This parameter is supported only by the `tongyi-embedding-vision-plus-2026-03-06` and `tongyi-embedding-vision-flash-2026-03-06` models.
        </Accordion>
      </td>
    </tr>
  </tbody>
</table>

<table style={{ display: "table", tableLayout: "fixed", width: "100%", overflowWrap: "anywhere" }}>
  <colgroup>
    <col style={{ width: "54.58%" }} />

    <col style={{ width: "45.42%" }} />
  </colgroup>

  <tbody>
    <tr>
      <td style={{ verticalAlign: "top" }}>
        ### Response <span id="9ea3a66e2a0uv" />
      </td>

      <td style={{ verticalAlign: "top" }} rowSpan={6}>
        <Tabs>
          <Tab title="Successful response">
            ```json expandable
            {
                "output": {
                    "embeddings": [
                        {
                            "index": 0,
                            "embedding": [
                                -0.026611328125,
                                -0.016571044921875,
                                -0.02227783203125,
                                ...
                            ],
                            "type": "text"
                        },
                        {
                            "index": 1,
                            "embedding": [
                                0.051544189453125,
                                0.007717132568359375,
                                0.026611328125,
                                ...
                            ],
                            "type": "image"
                        },
                        {
                            "index": 2,
                            "embedding": [
                                -0.0217437744140625,
                                -0.016448974609375,
                                0.040679931640625,
                                ...
                            ],
                            "type": "video"
                        }
                    ]
                },
                "usage": {
                    "input_tokens": 903,
                    "input_tokens_details": {
                        "image_tokens": 896,
                        "text_tokens": 7
                    },
                    "output_tokens": 3,
                    "total_tokens": 906
                },
                "request_id": "1fff9502-a6c5-9472-9ee1-73930fdd04c5"
            }
            ```

            <Note>
              The `usage` field varies by model. See the following descriptions:

              - `tongyi-embedding-vision-*` series models: Return `input_tokens` (sum of text and image tokens), `input_tokens_details` (including `image_tokens` and `text_tokens`), `output_tokens`, and `total_tokens`. The response example above is for this type of model.
              - `qwen3-vl-embedding`: Returns only `input_tokens` (text tokens only, including system template tokens), `image_tokens`, and `total_tokens` (= `input_tokens` + `image_tokens`). Does not return `input_tokens_details` or `output_tokens`. Example:
            </Note>

            ```json
            {
                "usage": {
                    "input_tokens": 43,
                    "image_tokens": 1247,
                    "total_tokens": 1290
                }
            }
            ```

            <Note>
              - `qwen2.5-vl-embedding`: Returns only `input_tokens` and `image_tokens`. Does not return `total_tokens`, `input_tokens_details`, or `output_tokens`.
              - `multimodal-embedding-v1`: Returns `input_tokens`, `image_tokens`, `image_count`, and `duration`. Does not return `total_tokens`, `input_tokens_details`, or `output_tokens`.
            </Note>
          </Tab>

          <Tab title="Error response">
            ```json
            {
                "code":"InvalidApiKey",
                "message":"Invalid API-key provided.",
                "request_id":"fb53c4ec-1c12-4fc4-a580-cdb7c3261fc1"
            }
            ```

            The following table lists common error codes for this API and troubleshooting suggestions. For the complete list of error codes, see [Error codes](https://docs.bailian.console.aliyun.com/en/model-studio/error-code).

            <table style={{ display: "table", tableLayout: "fixed", width: "100%", overflowWrap: "anywhere" }}><colgroup><col style={{ width: "18%" }} /><col style={{ width: "12%" }} /><col style={{ width: "35%" }} /><col style={{ width: "35%" }} /></colgroup><thead><tr><th style={{ verticalAlign: "top" }}><p><strong>Error code</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>HTTP status code</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Trigger condition</strong></p></th><th style={{ verticalAlign: "top" }}><p><strong>Troubleshooting</strong></p></th></tr></thead><tbody><tr><td style={{ verticalAlign: "top" }}><p><code>InvalidApiKey</code></p></td><td style={{ verticalAlign: "top" }}><p>401</p></td><td style={{ verticalAlign: "top" }}><p>The API key is invalid or has expired. Returns <code>Invalid API-key provided.</code></p></td><td style={{ verticalAlign: "top" }}><p>Make sure the <code>Authorization</code> request header uses the <code>Bearer sk-xxx</code> format and the API key is valid for the current account.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p><code>BadRequest.EmptyModel</code></p></td><td style={{ verticalAlign: "top" }}><p>400</p></td><td style={{ verticalAlign: "top" }}><p>The <code>model</code> field is missing from the request. Returns <code>Required parameter model missing from request.</code></p></td><td style={{ verticalAlign: "top" }}><p>Add the <code>model</code> field to the request body, using a model name from the model list in this document.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p><code>InvalidParameter</code></p></td><td style={{ verticalAlign: "top" }}><p>400</p></td><td style={{ verticalAlign: "top" }}><p>The <code>model</code> value does not exist. Returns <code>Model not exist.</code></p></td><td style={{ verticalAlign: "top" }}><p>Check the spelling of <code>model</code> and make sure the model is listed in the model list for the current region.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p><code>InvalidParameter</code></p></td><td style={{ verticalAlign: "top" }}><p>400</p></td><td style={{ verticalAlign: "top" }}><p><code>input.contents</code> is missing or is an empty array. Returns <code>input can not be empty: input.contents</code> or <code>contents input can not be empty: input.contents</code>. The tongyi-embedding-vision series (including the 2026-03-06 snapshot versions) does not validate this and returns 200 with an empty embedding array</p></td><td style={{ verticalAlign: "top" }}><p>Make sure <code>input.contents</code> exists and is a non-empty array, and each element contains a valid <code>text</code>, <code>image</code>, or <code>video</code> key.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p><code>InvalidParameter</code></p></td><td style={{ verticalAlign: "top" }}><p>400</p></td><td style={{ verticalAlign: "top" }}><p>The <code>dimension</code> value is not within the range of embedding dimensions supported by the selected model.</p></td><td style={{ verticalAlign: "top" }}><p>The value is taken from the vector dimensions supported by the model in the model list of this topic; <code>multimodal-embedding-v1</code> does not support the <code>dimension</code> parameter and is fixed at 1024 dimensions.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p><code>BadRequest</code></p></td><td style={{ verticalAlign: "top" }}><p>400</p></td><td style={{ verticalAlign: "top" }}><p>An element in <code>input.contents</code> has a value of the wrong type, such as a number passed to <code>text</code>.</p></td><td style={{ verticalAlign: "top" }}><p>Fix the element value types as described in the request parameters in this document. For example, the value of <code>text</code> must be a string.</p></td></tr><tr><td style={{ verticalAlign: "top" }}><p><code>InternalError.Algo</code></p></td><td style={{ verticalAlign: "top" }}><p>500</p></td><td style={{ verticalAlign: "top" }}><p>A server-side processing failure occurred.</p></td><td style={{ verticalAlign: "top" }}><p>Check the request body structure and make sure the <code>input</code> and <code>input.contents</code> fields exist and each element follows the request parameter descriptions in this document. If the error persists after the structure is verified, contact technical support with the <code>request\_id</code>.</p></td></tr></tbody></table>
          </Tab>
        </Tabs>
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>output</strong>`object`

        Task output.

        <Accordion title="Properties" defaultOpen>
          <strong>embeddings</strong>`array`

          A list of the resulting embeddings, where each object corresponds to an input element.

          <Accordion title="Properties" defaultOpen>
            <strong>index</strong>`int`

            The index of the result in the input list.

            <strong>embedding</strong>`array`

            The generated embedding array. The dimension depends on the model and the `dimension` parameter setting.

            <strong>type</strong>`string`

            The input type for this result. `text`, `image`, `video`, and `multi_images` correspond to text, image, video, and multi-image inputs, respectively. Special types include: `fused` is the fused embedding type returned by the `tongyi-embedding-vision-plus-2026-03-06` and `tongyi-embedding-vision-flash-2026-03-06` models; `fusion` is the type returned by the `qwen3-vl-embedding` or `qwen2.5-vl-embedding` model in fused embedding mode; `vl` is the type returned by the `qwen3-vl-embedding` model in independent embedding mode.
          </Accordion>
        </Accordion>
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>request\_id</strong>`string`

        Unique request identifier for tracing and troubleshooting.
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>code</strong>`string`

        Error code. Returned only for failed requests. See [Error codes](https://docs.bailian.console.aliyun.com/en/model-studio/error-code).
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>message</strong>`string`

        Detailed error message. Returned only for failed requests. See [Error codes](https://docs.bailian.console.aliyun.com/en/model-studio/error-code).
      </td>
    </tr>

    <tr>
      <td style={{ verticalAlign: "top" }}>
        <strong>usage</strong>`object`

        Statistics about token usage.

        <Accordion title="Properties" defaultOpen>
          <strong>input\_tokens</strong>`int`

          The number of tokens in the input content for the current request. For the `qwen3-vl-embedding` and `qwen2.5-vl-embedding` models, this value includes only text tokens (including system template tokens) and does not include image or video tokens. For the `tongyi-embedding-vision-*` series models, this value includes the total number of text, image, and video tokens.

          <strong>input\_tokens\_details</strong>`object`

          A detailed breakdown of input tokens. This field is returned only by the `tongyi-embedding-vision-*` series models. It is not returned by the `qwen3-vl-embedding`, `qwen2.5-vl-embedding`, or `multimodal-embedding-v1` models.

          <Accordion title="Properties" defaultOpen>
            <strong>image\_tokens</strong>`int`

            The number of Tokens consumed by the <strong>visual parts</strong> such as images or videos in the input content, <strong>excluding text</strong> (for the text part, see `text_tokens`). The number of Tokens consumed by an image depends on the resolution of the input image; the higher the resolution, the more Tokens are consumed. If the input is a video, the system first extracts frames from the video and then calculates Tokens based on the frame extraction results.

            <strong>text\_tokens</strong>`int`

            The number of tokens consumed by the <strong>text portion</strong> of the input (excluding visual portions such as images or videos).
          </Accordion>

          <strong>output\_tokens</strong>`int`

          The number of tokens in the output for the current request. This field is returned only by the `tongyi-embedding-vision-*` series models.

          <strong>total\_tokens</strong>`int`

          The total number of input and output tokens. This field is returned by the `qwen3-vl-embedding` and `tongyi-embedding-vision-*` models, but not by the `qwen2.5-vl-embedding` or `multimodal-embedding-v1` models. For the `qwen3-vl-embedding` model, `total_tokens` = `input_tokens` + `image_tokens`.

          <strong>image\_tokens</strong>`int`

          The number of Tokens consumed by the <strong>visual parts</strong> such as images or videos in the input of this request (<strong>excluding text</strong>). The number of Tokens consumed by an image depends on the resolution of the input image; the system performs frame extraction on input videos, with the frame count limit controlled by system configuration, and then calculates Tokens based on the processing results. Only `qwen3-vl-embedding`, `qwen2.5-vl-embedding`, and `multimodal-embedding-v1` return this field (as a top-level field); for the `tongyi-embedding-vision-*` series models, image Tokens are included in `input_tokens_details.image_tokens`.

          <strong>image\_count</strong>`int`

          The number of images in the input for the current request. This field is returned only by the `multimodal-embedding-v1` model.

          <strong>duration</strong>`int`

          The duration of the input video in seconds. This field is returned only by the `multimodal-embedding-v1` model.
        </Accordion>
      </td>
    </tr>
  </tbody>
</table>

## SDK usage <span id="0b996e6ff5j2a" />

> The input parameter of the SDK corresponds to input.contents in the HTTP request body, and the two have <strong>inconsistent</strong> structures.

### Code examples <span id="398d2f2a026yi" />

<Tabs>
  <Tab title="Image embedding">
    <Tabs>
      <Tab title="Image URL">
        ```python
        import os
        import dashscope
        from dashscope import DashScopeError
        # 以下为华北2（北京）地域的配置，调用时请将{WorkspaceId}替换为真实的业务空间ID，各地域的region取值不同。
        client = dashscope.Client(
            # 若没有配置环境变量，请用阿里云百炼API Key将下行替换为：api_key="sk-xxx",
            # 各地域的API Key不同。获取API Key：https://help.aliyun.com/zh/model-studio/get-api-key
            api_key=os.getenv("DASHSCOPE_API_KEY"),
            workspace="{WorkspaceId}",
            region="cn-beijing",
        )
        # 实际使用中请将url地址替换为您的图片url地址
        image = "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png"
        input = [{'image': image}]
        try:
            # 调用模型接口
            resp = client.multimodal.embeddings.create(
                model="tongyi-embedding-vision-plus",
                input=input
            )
            # 向量结果：resp.embeddings[i].embedding 为向量数组，resp.embeddings[i].index 为输入序号
            print(resp.model_dump_json(indent=4))
        except DashScopeError as e:
            print(f"HTTP返回码：{e.status_code}")
            print(f"错误码：{e.code}")
            print(f"错误信息：{e.message}")
            print("请参考文档：https://help.aliyun.com/zh/model-studio/developer-reference/error-code")
        ```
      </Tab>

      <Tab title="Local image">
        To generate an embedding from a local image, convert the image to a Base64 string:

        ```python expandable
        import os
        import base64
        import dashscope
        from dashscope import DashScopeError
        # 以下为华北2（北京）地域的配置，调用时请将{WorkspaceId}替换为真实的业务空间ID，各地域的region取值不同。
        client = dashscope.Client(
            # 若没有配置环境变量，请用阿里云百炼API Key将下行替换为：api_key="sk-xxx",
            # 各地域的API Key不同。获取API Key：https://help.aliyun.com/zh/model-studio/get-api-key
            api_key=os.getenv("DASHSCOPE_API_KEY"),
            workspace="{WorkspaceId}",
            region="cn-beijing",
        )
        # 读取图片并转换为Base64,实际使用中请将xxx.png替换为您的图片文件名或路径
        image_path = "xxx.png"
        with open(image_path, "rb") as image_file:
            # 读取文件并转换为Base64
            base64_image = base64.b64encode(image_file.read()).decode('utf-8')
        # 设置图像格式
        image_format = "png"  # 根据实际情况修改，比如jpg、bmp 等
        image_data = f"data:image/{image_format};base64,{base64_image}"
        # 输入数据
        input = [{'image': image_data}]
        try:
            # 调用模型接口
            resp = client.multimodal.embeddings.create(
                model="tongyi-embedding-vision-plus",
                input=input
            )
            print(resp.model_dump_json(indent=4))
        except DashScopeError as e:
            print(f"HTTP返回码：{e.status_code}")
            print(f"错误码：{e.code}")
            print(f"错误信息：{e.message}")
            print("请参考文档：https://help.aliyun.com/zh/model-studio/developer-reference/error-code")
        ```
      </Tab>
    </Tabs>
  </Tab>

  <Tab title="Video embedding">
    > Currently, the model only supports video input via URL. Local video files are not supported.

    ```python
    import os
    import dashscope
    from dashscope import DashScopeError
    # 以下为华北2（北京）地域的配置，调用时请将{WorkspaceId}替换为真实的业务空间ID，各地域的region取值不同。
    client = dashscope.Client(
        # 若没有配置环境变量，请用阿里云百炼API Key将下行替换为：api_key="sk-xxx",
        # 各地域的API Key不同。获取API Key：https://help.aliyun.com/zh/model-studio/get-api-key
        api_key=os.getenv("DASHSCOPE_API_KEY"),
        workspace="{WorkspaceId}",
        region="cn-beijing",
    )
    # 实际使用中请将url地址替换为您的视频url地址
    video = "https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250107/lbcemt/new+video.mp4"
    input = [{'video': video}]
    try:
        # 调用模型接口
        resp = client.multimodal.embeddings.create(
            model="tongyi-embedding-vision-plus",
            input=input
        )
        print(resp.model_dump_json(indent=4))
    except DashScopeError as e:
        print(f"HTTP返回码：{e.status_code}")
        print(f"错误码：{e.code}")
        print(f"错误信息：{e.message}")
        print("请参考文档：https://help.aliyun.com/zh/model-studio/developer-reference/error-code")
    ```
  </Tab>

  <Tab title="Text embedding">
    ```python
    import os
    import dashscope
    from dashscope import DashScopeError
    # 以下为华北2（北京）地域的配置，调用时请将{WorkspaceId}替换为真实的业务空间ID，各地域的region取值不同。
    client = dashscope.Client(
        # 若没有配置环境变量，请用阿里云百炼API Key将下行替换为：api_key="sk-xxx",
        # 各地域的API Key不同。获取API Key：https://help.aliyun.com/zh/model-studio/get-api-key
        api_key=os.getenv("DASHSCOPE_API_KEY"),
        workspace="{WorkspaceId}",
        region="cn-beijing",
    )
    text = "通用多模态表征模型示例"
    input = [{'text': text}]
    try:
        # 调用模型接口
        resp = client.multimodal.embeddings.create(
            model="tongyi-embedding-vision-plus",
            input=input
        )
        print(resp.model_dump_json(indent=4))
    except DashScopeError as e:
        print(f"HTTP返回码：{e.status_code}")
        print(f"错误码：{e.code}")
        print(f"错误信息：{e.message}")
        print("请参考文档：https://help.aliyun.com/zh/model-studio/developer-reference/error-code")
    ```
  </Tab>

  <Tab title="Fused embedding">
    ```python expandable
    import os
    import dashscope
    from dashscope import DashScopeError
    # 以下为华北2（北京）地域的配置，调用时请将{WorkspaceId}替换为真实的业务空间ID，各地域的region取值不同。
    client = dashscope.Client(
        # 若没有配置环境变量，请用百炼API Key将下行替换为：api_key="sk-xxx",
        # 各地域的API Key不同。获取API Key：https://help.aliyun.com/zh/model-studio/get-api-key
        api_key=os.getenv("DASHSCOPE_API_KEY"),
        workspace="{WorkspaceId}",
        region="cn-beijing",
    )

    # 多模态融合向量：将文本、图片、视频融合成一个融合向量
    # 适用于跨模态检索、图搜等场景
    text = "这是一段测试文本，用于生成多模态融合向量"
    image = "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png"
    video = "https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250107/lbcemt/new+video.mp4"

    # 输入包含文本、图片、视频，通过 enable_fusion 参数生成融合向量
    input_data = [
        {"text": text},
        {"image": image},
        {"video": video}
    ]

    try:
        # 使用 qwen3-vl-embedding 生成融合向量
        resp = client.multimodal.embeddings.create(
            model="qwen3-vl-embedding",
            input=input_data,
            enable_fusion=True,
            # 可选参数：指定向量维度（支持 2560、2048、1536、1024、768、512、256，默认 2560）
            # dimension=1024
        )
        print(resp.model_dump_json(indent=4))
    except DashScopeError as e:
        print(f"HTTP返回码：{e.status_code}")
        print(f"错误码：{e.code}")
        print(f"错误信息：{e.message}")
        print("请参考文档：https://help.aliyun.com/zh/model-studio/developer-reference/error-code")
    ```
  </Tab>

  <Tab title="Multi-image fused embedding">
    Use `qwen3-vl-embedding` to fuse multiple images and text into a single embedding. To fuse multiple images, pass multiple `image` items. This is ideal for semantic retrieval using multi-angle product images and a text description.

    ```python expandable
    import os
    import dashscope
    from dashscope import DashScopeError
    # 以下为华北2（北京）地域的配置，调用时请将{WorkspaceId}替换为真实的业务空间ID，各地域的region取值不同。
    client = dashscope.Client(
        # 若没有配置环境变量，请用百炼API Key将下行替换为：api_key="sk-xxx",
        # 各地域的API Key不同。获取API Key：https://help.aliyun.com/zh/model-studio/get-api-key
        api_key=os.getenv("DASHSCOPE_API_KEY"),
        workspace="{WorkspaceId}",
        region="cn-beijing",
    )

    # 多图+文本融合向量：将多张商品图片和描述文本融合为 1 个向量
    # 适用于商品多角度图片+描述文本的综合语义检索
    text = "白色运动鞋，轻量透气，适合跑步和日常穿着"
    image1 = "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png"
    image2 = "https://img.alicdn.com/imgextra/i3/O1CN01rdstgY1uiZWt8gqSL_!!6000000006071-0-tps-1970-356.jpg"

    # 传入多个 image 条目实现多图融合，enable_fusion=True 将所有输入融合为 1 个向量
    input_data = [
        {"text": text},
        {"image": image1},
        {"image": image2}
    ]

    try:
        resp = client.multimodal.embeddings.create(
            model="qwen3-vl-embedding",
            input=input_data,
            enable_fusion=True
        )
        print(resp.model_dump_json(indent=4))
    except DashScopeError as e:
        print(f"HTTP返回码：{e.status_code}")
        print(f"错误码：{e.code}")
        print(f"错误信息：{e.message}")
        print("请参考文档：https://help.aliyun.com/zh/model-studio/developer-reference/error-code")
    ```
  </Tab>

  <Tab title="2026-03-06 snapshot example">
    > This example shows how to use the `tongyi-embedding-vision-plus-2026-03-06` model and its `res_level` (resolution) and `max_video_frames` (video frames) parameters. Built on the Qwen3 foundation, this model supports 30+ languages and generates both independent and fused embeddings.

    ```python expandable
    import os
    import dashscope
    from dashscope import DashScopeError
    # 以下为华北2（北京）地域的配置，调用时请将{WorkspaceId}替换为真实的业务空间ID，各地域的region取值不同。
    client = dashscope.Client(
        # 若没有配置环境变量，请用百炼API Key将下行替换为：api_key="sk-xxx",
        # 各地域的API Key不同。获取API Key：https://help.aliyun.com/zh/model-studio/get-api-key
        api_key=os.getenv("DASHSCOPE_API_KEY"),
        workspace="{WorkspaceId}",
        region="cn-beijing",
    )

    # tongyi-embedding-vision-plus-2026-03-06 示例
    # 支持 res_level（多分辨率）和 max_video_frames（视频帧数）参数
    image = "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png"
    video = "https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250107/lbcemt/new+video.mp4"
    text = "这是1个视觉多模态表征模型"

    input_data = [
        {"text": text},
        {"image": image},
        {"video": video}
    ]

    try:
        # 调用 2026-03-06 快照版本模型
        resp = client.multimodal.embeddings.create(
            model="tongyi-embedding-vision-plus-2026-03-06",
            input=input_data,
            dimension=1152,      # 支持 1152/1024/512/256/128/64
            res_level=1,         # 分辨率档位：0/1/2/3，默认 1
            max_video_frames=64  # 视频最大采样帧数，默认 8，最大 64
        )
        print(resp.model_dump_json(indent=4))
    except DashScopeError as e:
        print(f"HTTP返回码：{e.status_code}")
        print(f"错误码：{e.code}")
        print(f"错误信息：{e.message}")
        print("请参考文档：https://help.aliyun.com/zh/model-studio/developer-reference/error-code")
    ```

    To generate a <strong>fused embedding</strong> with the 2026-03-06 version, place text, image, and video in the same content object. The model fuses all inputs into a single embedding with the type `fused`.

    ```python expandable
    import os
    import dashscope
    from dashscope import DashScopeError
    # 以下为华北2（北京）地域的配置，调用时请将{WorkspaceId}替换为真实的业务空间ID，各地域的region取值不同。
    client = dashscope.Client(
        # 若没有配置环境变量，请用百炼API Key将下行替换为：api_key="sk-xxx",
        # 各地域的API Key不同。获取API Key：https://help.aliyun.com/zh/model-studio/get-api-key
        api_key=os.getenv("DASHSCOPE_API_KEY"),
        workspace="{WorkspaceId}",
        region="cn-beijing",
    )

    # 融合向量：将 text/image/video 放在同一个 content 对象中
    # 模型会将所有输入融合编码为 1 个向量，type 为 "fused"
    text = "白色运动鞋，轻量透气，适合跑步和日常穿着"
    image = "https://dashscope.oss-cn-beijing.aliyuncs.com/images/256_1.png"

    # 同一对象中的多模态内容会被融合为 1 个向量
    input_data = [
        {"text": text, "image": image}
    ]

    try:
        resp = client.multimodal.embeddings.create(
            model="tongyi-embedding-vision-plus-2026-03-06",
            input=input_data,
            dimension=1152
        )
        print(resp.model_dump_json(indent=4))
    except DashScopeError as e:
        print(f"HTTP返回码：{e.status_code}")
        print(f"错误码：{e.code}")
        print(f"错误信息：{e.message}")
        print("请参考文档：https://help.aliyun.com/zh/model-studio/developer-reference/error-code")
    ```
  </Tab>

  <Tab title="dashscope CLI">
    ```bash
    export DASHSCOPE_API_KEY="your-api-key"
    # 将 {WorkspaceId} 替换为业务空间ID；该模型仅在北京和新加坡地域提供，使用新加坡时将 cn-beijing 替换为 ap-southeast-1
    export DASHSCOPE_HTTP_BASE_URL="https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api/v1"
    dashscope multimodal-embedding create -m tongyi-embedding-vision-plus --text "你好世界"
    ```

    <Tip>The SDK Expert interactive assistant can accomplish the same development and troubleshooting in natural language. See [DashScope SDK Expert](https://docs.bailian.console.aliyun.com/en/model-studio/dashscope-sdk-expert).</Tip>

    For the complete region table, see [Base URL overview](https://docs.bailian.console.aliyun.com/en/model-studio/base-url).
  </Tab>
</Tabs>

### Output example <span id="81b889218b9g2" />

```json expandable
{
    "request_id": "40532987-ba72-42aa-a178-bb58b52fb7f3",
    "embeddings": [
        {
            "index": 0,
            "embedding": [
                -0.009490966796875,
                -0.024871826171875,
                -0.031280517578125,
                ...
            ],
            "type": "text"
        }
    ],
    "usage": {
        "input_tokens": 10,
        "input_tokens_details": {
            "image_tokens": 0,
            "text_tokens": 10
        },
        "output_tokens": 1,
        "total_tokens": 11
    }
}
```

## Error codes <span id="OajFO" />

If the model call fails and returns an error message, see [Error codes](https://docs.bailian.console.aliyun.com/en/model-studio/error-code) for resolution.
