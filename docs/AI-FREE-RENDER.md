# Free standalone EcoBite AI service

Deploy only the AI in your own workspace. Your friend's existing backend and web
services keep their deployments. No shared paid workspace is required.

Source branch: `codex/ai-render-free`. Blueprint: `render.yaml`.

## Deployment

1. In Render, connect GitHub and authorize the private `Rukaaaaaaaa/EcoBite` repo.
2. Create a Blueprint from that repository; select `codex/ai-render-free` and `render.yaml`.
3. Confirm `ecobite-ai-chat` has the **Free** instance type and apply.
4. Wait for Live. `/health` must report `model_version: v0.4`,
   `understander: phobert-onnx-fp16-storage`, and `auth: true`.
5. In Environment, copy the generated `AI_SERVICE_KEY` privately to your friend.
   Do not post it in chat, source control, or screenshots.

Render generates the secret through `generateValue: true`; no secret lives in Git.
The model uses Git LFS in this private repository. The build attempts `git lfs pull`
if the checkout contains a pointer and always verifies artifact hashes. Missing LFS
credentials or quota fail the build; there is no keyword fallback. Native Render Git
LFS fetching still needs verification during the first cloud build.

## Your friend's backend

On `ecobitebackend`, set:

```dotenv
AI_SERVICE_URL=https://<actual-AI-service-hostname>.onrender.com
AI_SERVICE_KEY=<the-identical-generated-key>
```

Use the actual AI URL from Render, without `/ai/message` or `/api` appended.
Save and deploy the backend, verify its startup AI probe, and test chat while
logged in at `https://ecobite-nrjx.onrender.com`. The app calls authenticated
`POST /api/assistant/message`; only the backend calls AI `/ai/message` and `/filter`.
Never put the service key in browser environment variables.

## Validation and limits

Large weights use FP16 storage and FP32 calculations. ONNX optimizations are disabled
to prevent constant folding from expanding all weights in RAM. This is compressed
storage, separate from the rejected 8-bit classifier. Priority-based execution
consumes expanded weights near their operators; the default order briefly expanded
too many weights at once and exceeded 512 MiB. Startup runs a real prediction before
opening the health endpoint so an inference allocation failure cannot report ready.

The 512 existing validation messages produced identical structured outputs to
the original frozen v0.4 model. Initial after-request sampling reported about 378 MiB
but missed a temporary 643 MiB peak. With priority-based execution, millisecond
sampling during inference measures about 400 MiB locally.
The manifest records provenance and hashes. This does not guarantee unseen-message
equivalence or Linux memory use. Verify actual Render memory, health, authentication
and inference before treating it as live.

Render Free sleeps after inactivity. The first request can outlast the backend AI
timeout: wait for AI `/health` to respond, then retry chat. No keep-alive jobs are
configured. This is a free demo deployment.

The original model and freeze manifest are unchanged. Production uses no Torch.
