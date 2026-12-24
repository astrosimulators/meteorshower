// SPDX-License-Identifier: AGPL-3.0-only

// Both the sky and the meteor renderer accumulate light in RGBA16F.
// Enable either extension before allocating any resources for that renderer.
export function requireHalfFloatBuffers(gl) {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
    throw new Error('Half-float color buffers are unavailable', { cause: 'graphics-unavailable' });
}

// All full-resolution passes share the drawing buffer extent. Reallocate
// only on resize, keeping the same texture handle for subsequent passes.
export function createRenderTarget(gl, format, { depthStencil = false } = {}) {
  const type = format === gl.RGBA16F ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const depth = depthStencil ? gl.createRenderbuffer() : null;
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  let width, height;
  return {
    texture,
    bind() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      if (width === gl.drawingBufferWidth && height === gl.drawingBufferHeight) return;
      width = gl.drawingBufferWidth;
      height = gl.drawingBufferHeight;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, gl.RGBA, type, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      if (depth) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depth);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      }
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        throw Error('Incomplete render target (0x' + status.toString(16) + ')');
      }
    },
    dispose() {
      if (depth) gl.deleteRenderbuffer(depth);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
    },
  };
}
