import {
  embedStyleUrls,
  readAsDataUrl,
  selfStyledCapture,
} from '@ograf-editor/ograf-runtime/src/selfStyledCapture';
import { awaitExportOperation } from './exportAbort';
import { usedFontFaceCss } from '@ograf-editor/ograf-runtime/src/fontEmbedding';

type CaptureElement = HTMLElement | SVGElement;

interface ViewportCaptureOptions {
  width: number;
  height: number;
  canvasWidth: number;
  canvasHeight: number;
  fontEmbedCSS: string;
}

let captureSequence = 0;
const CAPTURE_ATTRIBUTE = 'data-ograf-viewport-capture';
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

function unavailableResource(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false;
  const error = cause as { name?: string; message?: string };
  return (
    [
      'TypeError',
      'NetworkError',
      'SecurityError',
      'NotReadableError',
      'InvalidStateError',
    ].includes(error.name ?? '') || /^\d{3}$/.test(error.message ?? '')
  );
}

function localSvgReferences(value: string, original: CaptureElement): string {
  return value.replace(
    /url\(\s*(["']?)([^"')]+)\1\s*\)/g,
    (match, _quote: string, reference: string) => {
      if (reference.startsWith('#') || reference.startsWith('data:')) return match;
      const url = new URL(reference, original.baseURI);
      if (!url.hash) return match;
      const fragment = url.hash;
      url.hash = '';
      const documentUrl = new URL(original.ownerDocument.URL);
      documentUrl.hash = '';
      if (url.href === documentUrl.href) return `url("${fragment}")`;
      // about:blank/srcdoc frames can inherit their parent's base without sharing its document.
      const base = new URL(original.ownerDocument.baseURI);
      base.hash = '';
      if (url.href === base.href) {
        const scope = original.getRootNode() as Document | ShadowRoot;
        if (
          'getElementById' in scope &&
          scope.getElementById(decodeURIComponent(fragment.slice(1)))
        )
          return `url("${fragment}")`;
      }
      return match;
    },
  );
}

function computedDeclarations(
  current: CSSStyleDeclaration,
  style: CSSStyleDeclaration,
  original: CaptureElement,
): void {
  for (let index = 0; index < current.length; index++) {
    const name = current.item(index);
    // Resolved declarations already contain their variable values; the page's tokens are unneeded.
    if (name.startsWith('--')) continue;
    style.setProperty(
      name,
      localSvgReferences(current.getPropertyValue(name), original),
      current.getPropertyPriority(name),
    );
  }
  // Preserve this frame rather than restarting a stylesheet animation in the copied document.
  style.setProperty('animation', 'none', 'important');
  style.setProperty('transition', 'none', 'important');
}

function replacement(originalCopy: CaptureElement, tag: string): HTMLElement {
  const result = originalCopy.ownerDocument.createElement(tag);
  for (const { name, value } of Array.from(originalCopy.attributes))
    result.setAttribute(name, value);
  return result;
}

/**
 * Capture Studio's stylesheet-driven UI with the runtime's resource embedding and rasterizer.
 * Only copies are styled or decorated; the owner's live document and control state are untouched.
 */
export async function captureViewportCanvas(
  root: HTMLElement,
  options: ViewportCaptureOptions,
  signal?: AbortSignal,
): Promise<HTMLCanvasElement> {
  signal?.throwIfAborted();
  const owner = root.ownerDocument;
  const view = owner.defaultView;
  if (!view) throw new Error('A viewport outside a window cannot be drawn.');
  for (const size of [options.width, options.height, options.canvasWidth, options.canvasHeight])
    if (!Number.isFinite(size) || size <= 0)
      throw new Error('Viewport capture dimensions must be positive finite numbers.');

  const prefix = `ograf-viewport-${++captureSequence}`;
  const identifiers = new Map<CaptureElement, string>();
  const mediaPictures = new Map<CaptureElement, string>();
  const embedded = new Map<string, Promise<string>>();
  const rules: Promise<string>[] = [];
  const embed = (reference: string): Promise<string> => {
    const url = new URL(reference, owner.baseURI).href;
    let result = embedded.get(url);
    if (!result) {
      result = readAsDataUrl(view, url).catch((cause: unknown) => {
        signal?.throwIfAborted();
        if (!unavailableResource(cause)) throw cause;
        return url;
      });
      embedded.set(url, result);
    }
    return result;
  };

  // Prepare pseudo-element rules before cloning: the clone hook itself stays synchronous.
  const visit = (element: CaptureElement): void => {
    signal?.throwIfAborted();
    if (identifiers.has(element)) return;
    const identifier = `${prefix}-${identifiers.size}`;
    identifiers.set(element, identifier);
    for (const pseudo of ['::before', '::after']) {
      const current = view.getComputedStyle(element, pseudo);
      const content = current.getPropertyValue('content');
      if (!content || content === 'none' || content === 'normal') continue;
      const declaration = owner.createElement('span').style;
      computedDeclarations(current, declaration, element);
      rules.push(
        embedStyleUrls(declaration.cssText, embed).then(
          (css) => `[${CAPTURE_ATTRIBUTE}="${identifier}"]${pseudo}{${css}}`,
        ),
      );
    }
    if (element.namespaceURI === HTML_NAMESPACE && element.localName === 'video') {
      const video = element as HTMLVideoElement;
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        const picture = owner.createElement('canvas');
        picture.width = video.videoWidth;
        picture.height = video.videoHeight;
        const context = picture.getContext('2d');
        if (!context) throw new Error('The browser could not snapshot a viewport video.');
        try {
          context.drawImage(video, 0, 0);
          mediaPictures.set(element, picture.toDataURL());
        } catch (cause) {
          if (!unavailableResource(cause)) throw cause;
        }
      }
      if (!mediaPictures.has(element) && video.poster) {
        if (video.poster.startsWith('data:')) mediaPictures.set(element, video.poster);
        else
          rules.push(
            embed(video.poster).then((data) => {
              mediaPictures.set(element, data);
              return '';
            }),
          );
      }
    }
    if (element.namespaceURI === HTML_NAMESPACE && element.localName === 'iframe') {
      const frame = element as HTMLIFrameElement;
      let body: HTMLElement | null = null;
      try {
        body = frame.contentDocument?.body ?? null;
      } catch {
        /* Cross-origin frames stay blank. */
      }
      const width = frame.clientWidth;
      const height = frame.clientHeight;
      if (body && width > 0 && height > 0) {
        const frameBody = body;
        rules.push(
          (async () => {
            const frameFonts = await awaitExportOperation(
              usedFontFaceCss(frameBody, true, 'computed'),
              signal,
            );
            const picture = await captureViewportCanvas(
              frameBody,
              {
                width,
                height,
                canvasWidth: width,
                canvasHeight: height,
                fontEmbedCSS: [options.fontEmbedCSS, frameFonts].filter(Boolean).join('\n'),
              },
              signal,
            );
            mediaPictures.set(element, picture.toDataURL());
            return '';
          })(),
        );
      }
    }
    const assigned =
      element.localName === 'slot' && 'assignedNodes' in element
        ? (element as HTMLSlotElement).assignedNodes({ flatten: true })
        : undefined;
    const children = assigned?.length ? assigned : (element.shadowRoot ?? element).childNodes;
    for (const child of Array.from(children))
      if (child.nodeType === 1 && 'style' in child) visit(child as CaptureElement);
  };
  let pseudoCSS: string;
  try {
    visit(root);
    pseudoCSS = (await awaitExportOperation(Promise.all(rules), signal)).filter(Boolean).join('\n');
  } catch (cause) {
    void Promise.allSettled(rules);
    throw cause;
  }
  signal?.throwIfAborted();

  const canvas = await selfStyledCapture(root, {
    ...options,
    style: { width: `${options.width}px`, height: `${options.height}px` },
    embedded,
    skipUnreadable: true,
    prepareElement(original, imported, isRoot) {
      signal?.throwIfAborted();
      let copy = imported;
      const current = view.getComputedStyle(original);
      computedDeclarations(current, copy.style, original);
      // Scroll offsets are live state, not markup. Move each direct child with the parent's
      // scroll while leaving its overflow clipping and the child's own transform intact.
      const parent = original.parentElement;
      if (
        !isRoot &&
        parent &&
        current.position !== 'fixed' &&
        (parent.scrollLeft || parent.scrollTop)
      ) {
        const transform = current.transform === 'none' ? '' : current.transform;
        copy.style.setProperty(
          'transform',
          `translate(${-parent.scrollLeft}px, ${-parent.scrollTop}px) ${transform}`.trim(),
        );
      }
      const identifier = identifiers.get(original);
      if (identifier) copy.setAttribute(CAPTURE_ATTRIBUTE, identifier);

      if (original.namespaceURI === HTML_NAMESPACE) {
        if (original.localName === 'input') {
          const input = original as HTMLInputElement;
          const target = copy as HTMLInputElement;
          // A password is shown masked. Its actual value must not enter serialized SVG markup.
          const value =
            input.type === 'password'
              ? '•'.repeat(input.value.length)
              : input.type === 'hidden'
                ? ''
                : input.value;
          target.setAttribute('value', value);
          if (input.checked) target.setAttribute('checked', '');
          else target.removeAttribute('checked');
          if (input.type === 'checkbox' && input.indeterminate) {
            copy = replacement(copy, 'span');
            copy.style.setProperty('appearance', 'none');
            copy.style.setProperty(
              'background-color',
              current.accentColor === 'auto' ? '#0075ff' : current.accentColor,
            );
            copy.style.setProperty('border-radius', '2px');
            copy.style.setProperty('position', 'relative');
            const dash = copy.ownerDocument.createElement('span');
            dash.style.cssText =
              'position:absolute;left:20%;right:20%;top:45%;height:10%;background:white';
            copy.appendChild(dash);
          }
        } else if (original.localName === 'textarea') {
          const textarea = original as HTMLTextAreaElement;
          copy = replacement(copy, 'div');
          copy.style.setProperty('overflow', 'hidden');
          const text = copy.ownerDocument.createElement('div');
          text.textContent = textarea.value || textarea.placeholder;
          if (!textarea.value && textarea.placeholder) {
            const placeholder = view.getComputedStyle(original, '::placeholder');
            for (const name of ['color', 'opacity', 'font-style', 'font-weight'])
              text.style.setProperty(name, placeholder.getPropertyValue(name));
          }
          text.style.setProperty('white-space', current.whiteSpace);
          text.style.setProperty('overflow-wrap', current.overflowWrap);
          text.style.setProperty(
            'transform',
            `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`,
          );
          copy.appendChild(text);
        } else if (original.localName === 'option') {
          if ((original as HTMLOptionElement).selected) copy.setAttribute('selected', '');
          else copy.removeAttribute('selected');
        } else if (original.localName === 'img') {
          const image = original as HTMLImageElement;
          if (image.currentSrc) {
            copy.setAttribute('src', image.currentSrc);
            copy.removeAttribute('srcset');
            copy.removeAttribute('sizes');
          }
        } else if (original.localName === 'video' || original.localName === 'iframe') {
          const picture = mediaPictures.get(original);
          copy = replacement(copy, picture ? 'img' : 'div');
          copy.removeAttribute('src');
          copy.removeAttribute('poster');
          if (picture) copy.setAttribute('src', picture);
        }
      }
      if (isRoot && pseudoCSS) {
        const style = copy.ownerDocument.createElement('style');
        style.textContent = pseudoCSS;
        copy.appendChild(style);
      }
      return copy;
    },
  })(signal);
  signal?.throwIfAborted();
  return canvas;
}
