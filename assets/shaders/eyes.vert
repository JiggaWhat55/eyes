#version 300 es
layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec2 aUv;

out vec2 vScreenUv;

void main() {
    vScreenUv = aUv;
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
