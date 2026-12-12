// Shorthands for the post passes' TSL node types (src/render/post.ts and its parts).
import type { Node } from 'three/webgpu';

export type N = Node<'vec3'>;
export type F = Node<'float'>;
export type V2 = Node<'vec2'>;
export type V4 = Node<'vec4'>;
