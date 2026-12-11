import { useState } from 'react'
import { IMG_FALLBACK } from '../../utils/media'

/**
 * ImageWithFallback — reusable image component that gracefully falls back
 * to a soft gray SVG placeholder when src is missing or image fails to load.
 * Automatically resets error state whenever `src` changes so newly uploaded
 * covers display immediately without requiring a full page reload.
 */
export default function ImageWithFallback({
  src,
  alt = '',
  className = '',
  style = {},
  fallback = IMG_FALLBACK,
  ...rest
}) {
  const [failedSrc, setFailedSrc] = useState(null)

  const hasError = !src || failedSrc === src
  const imgSrc = hasError ? fallback : src

  return (
    <img
      key={src || 'fallback'}
      src={imgSrc}
      alt={alt}
      className={`img-crisp ${className}`.trim()}
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        display: 'block',
        imageRendering: '-webkit-optimize-contrast',
        transform: 'translateZ(0)',
        backfaceVisibility: 'hidden',
        ...style,
      }}
      onError={() => {
        if (src && failedSrc !== src) setFailedSrc(src)
      }}
      loading="lazy"
      decoding="async"
      {...rest}
    />
  )
}
