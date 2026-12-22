import { useState } from 'react';
import { ArrowRight, Loader2, RefreshCw, Search } from 'lucide-react';
import { getCategoryImage, getDishImage, getRestaurantImage, useImageMaps } from '../../services/images.js';
import { initials } from '../../services/format.js';

/** Image with reserved space and a neutral branded fallback (never an unrelated photo). */
export function Photo({
  src,
  alt,
  className = '',
  eager = false,
  fallbackLabel,
  width,
  height,
  contain = false,
}: {
  src: string | null;
  alt: string;
  className?: string;
  eager?: boolean;
  fallbackLabel?: string;
  width?: number;
  height?: number;
  contain?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!src || failed)
    return (
      <span className={`photo-fallback ${className}`} role={alt ? 'img' : undefined} aria-label={alt || undefined}>
        <span>{fallbackLabel ? initials(fallbackLabel) : 'twiggy'}</span>
      </span>
    );
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      style={contain ? { objectFit: 'contain' } : undefined}
      onError={() => setFailed(true)}
    />
  );
}

export function DishPhoto(props: { dishId: string; name: string; eager?: boolean; className?: string; decorative?: boolean }) {
  useImageMaps();
  return (
    <Photo
      src={getDishImage(props.dishId)}
      alt={props.decorative ? '' : props.name}
      eager={props.eager}
      className={props.className}
      fallbackLabel={props.name}
      width={640}
      height={400}
    />
  );
}

export function RestaurantPhoto(props: { id: string; name: string; size?: 'card' | 'banner'; eager?: boolean; className?: string; dishFallback?: string | null }) {
  useImageMaps();
  const src = props.dishFallback ? getDishImage(props.dishFallback) : getRestaurantImage(props.id, props.size);
  return (
    <Photo
      src={src}
      alt={`${props.name} cover`}
      eager={props.eager}
      className={props.className}
      fallbackLabel={props.name}
      width={props.size === 'banner' ? 1200 : 640}
      height={props.size === 'banner' ? 600 : 320}
    />
  );
}

export function CategoryPhoto({ cuisine }: { cuisine: string }) {
  useImageMaps();
  return <Photo src={getCategoryImage(cuisine)} alt="" eager contain width={72} height={72} fallbackLabel={cuisine} />;
}

/** Indian food-label style diet indicator, with a text alternative. */
export function DietMark({ vegType, className = '' }: { vegType: string; className?: string }) {
  const label = vegType === 'veg' ? 'Vegetarian' : vegType === 'egg' ? 'Contains egg' : 'Non-vegetarian';
  return <span className={`diet-mark diet-${vegType} ${className}`} role="img" aria-label={label} title={label} />;
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <Loader2 className="spin" size={15} aria-label={label} />;
}

export function EmptyState({
  title,
  body,
  action,
  onAction,
  icon,
}: {
  title: string;
  body?: string;
  action?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
}) {
  return (
    <div className="empty-results">
      {icon ?? <Search size={21} />}
      <strong>{title}</strong>
      {body && <span>{body}</span>}
      {action && onAction && (
        <button onClick={onAction}>
          {action} <ArrowRight size={13} />
        </button>
      )}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="empty-results error-state" role="alert">
      <RefreshCw size={20} />
      <strong>Something went wrong</strong>
      <span>{message}</span>
      <button onClick={onRetry}>Try again</button>
    </div>
  );
}

export function SpiceLevel({ level }: { level: number }) {
  return (
    <span className="spice" aria-label={`Spice level ${level} of 5`} title={`Spice ${level}/5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <i key={i} className={i < level ? 'on' : ''} />
      ))}
    </span>
  );
}
