import React from 'react';
import { LucideIcon } from 'lucide-react';
import { useTranslation } from '../../i18n';

export interface SettingSectionHeaderProps {
  title: string;
  subtitle?: string;
  icon?: LucideIcon | React.ComponentType<{ className?: string }>;
  badge?: string;
  badgeVariant?: 'accent' | 'emerald' | 'cyan' | 'purple' | 'amber' | 'neutral' | 'danger';
  action?: React.ReactNode;
}

export const SettingSectionHeader: React.FC<SettingSectionHeaderProps> = ({
  title,
  subtitle,
  icon: Icon,
  badge,
  badgeVariant = 'accent',
  action,
}) => {
  const badgeClasses: Record<string, string> = {
    accent: 'bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] border-[var(--tv-accent-border)]',
    emerald: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30',
    cyan: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30',
    purple: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
    amber: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
    danger: 'bg-red-500/20 text-red-300 border-red-500/30',
    neutral: 'bg-white/10 text-zinc-300 border-white/15',
  };

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 mb-2 border-b border-white/10">
      <div className="flex items-center space-x-3.5 min-w-0 flex-1">
        {Icon && (
          <div className="w-11 h-11 rounded-xl bg-[#1b2030] border border-white/10 flex items-center justify-center text-[var(--tv-accent)] shrink-0">
            <Icon className="w-6 h-6" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center space-x-2.5">
            <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight truncate">{title}</h3>
            {badge && (
              <span className={`px-3 py-0.5 rounded-lg text-xs sm:text-sm font-black uppercase border shrink-0 ${badgeClasses[badgeVariant] || badgeClasses.accent}`}>
                {badge}
              </span>
            )}
          </div>
          {subtitle && <p className="text-sm sm:text-base text-zinc-300 font-medium mt-1 leading-snug truncate">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex items-center space-x-2 shrink-0 ml-auto">{action}</div>}
    </div>
  );
};

export interface SettingCardProps {
  title?: string;
  description?: string;
  badge?: string;
  badgeVariant?: 'accent' | 'emerald' | 'cyan' | 'purple' | 'amber' | 'neutral' | 'danger';
  icon?: LucideIcon | React.ComponentType<{ className?: string }>;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  noPadding?: boolean;
}

export const SettingCard: React.FC<SettingCardProps> = ({
  title,
  description,
  badge,
  badgeVariant = 'accent',
  icon: Icon,
  headerAction,
  children,
  className = '',
  noPadding = false,
}) => {
  const badgeClasses: Record<string, string> = {
    accent: 'bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] border-[var(--tv-accent-border)]',
    emerald: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30',
    cyan: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30',
    purple: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
    amber: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
    danger: 'bg-red-500/20 text-red-400 border-red-500/30',
    neutral: 'bg-white/10 text-zinc-300 border-white/15',
  };

  const hasHeader = title || Icon || badge || headerAction;

  return (
    <div className={`rounded-2xl bg-[#131722] border border-white/10 overflow-hidden ${noPadding ? '' : 'p-5'} ${className}`}>
      {hasHeader && (
        <div className={`flex items-center justify-between gap-4 ${noPadding ? 'p-5 pb-3' : 'mb-4'} border-b border-white/5 pb-3`}>
          <div className="flex items-center space-x-3 min-w-0 flex-1">
            {Icon && (
              <div className="w-9 h-9 rounded-lg bg-[#1b2030] border border-white/10 flex items-center justify-center text-[var(--tv-accent)] shrink-0">
                <Icon className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center space-x-2">
                {title && <h4 className="text-lg sm:text-xl font-black text-white truncate">{title}</h4>}
                {badge && (
                  <span className={`px-2.5 py-0.5 rounded text-xs sm:text-sm font-black uppercase border shrink-0 ${badgeClasses[badgeVariant] || badgeClasses.accent}`}>
                    {badge}
                  </span>
                )}
              </div>
              {description && <p className="text-sm text-zinc-300 font-medium mt-0.5 leading-snug truncate">{description}</p>}
            </div>
          </div>
          {headerAction && <div className="shrink-0 flex items-center ml-auto">{headerAction}</div>}
        </div>
      )}
      {children}
    </div>
  );
};

export interface SettingToggleProps {
  title: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  icon?: LucideIcon | React.ComponentType<{ className?: string }>;
  badge?: string;
  disabled?: boolean;
  dataTvPrimaryFocus?: boolean;
  className?: string;
}

export const SettingToggle: React.FC<SettingToggleProps> = ({
  title,
  description,
  checked,
  onChange,
  icon: Icon,
  badge,
  disabled = false,
  dataTvPrimaryFocus,
  className = '',
}) => {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      data-tv-primary-focus={dataTvPrimaryFocus ? 'true' : undefined}
      onClick={() => !disabled && onChange(!checked)}
      className={`tv-focusable w-full min-h-[4.25rem] p-5 rounded-xl bg-[#131722] border border-white/10 hover:border-white/20 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer ${
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      } ${className}`}
    >
      <div className="flex items-center space-x-3.5 pr-2 flex-1 min-w-0">
        {Icon && (
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
            checked
              ? 'bg-[var(--tv-accent-subtle)] border-[var(--tv-accent-border)] text-[var(--tv-accent)]'
              : 'bg-[#1b2030] border-white/10 text-zinc-400'
          }`}>
            <Icon className="w-5 h-5" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center space-x-2">
            <span className="text-base sm:text-lg font-bold text-white truncate">{title}</span>
            {badge && (
              <span className="px-2.5 py-0.5 rounded text-xs font-bold uppercase bg-white/10 text-zinc-300 border border-white/10 shrink-0">
                {badge}
              </span>
            )}
          </div>
          {description && (
            <p className="text-sm text-zinc-300 font-medium leading-relaxed mt-0.5 truncate">{description}</p>
          )}
        </div>
      </div>

      <div className="flex items-center space-x-2.5 shrink-0">
        <span className={`text-xs sm:text-sm font-mono font-black uppercase px-2.5 py-0.5 rounded shrink-0 ${
          checked ? 'bg-[var(--tv-accent)] text-black' : 'bg-white/10 text-zinc-400'
        }`}>
          {checked ? t('common.on') : t('common.off')}
        </span>
        <div className={`w-12 h-6 rounded-full p-0.5 transition-colors duration-200 border ${
          checked ? 'bg-[var(--tv-accent)] border-[var(--tv-accent)]' : 'bg-black/50 border-white/20'
        }`}>
          <div className={`w-4.5 h-4.5 rounded-full shadow transition-transform duration-200 ${
            checked ? 'translate-x-6 bg-black' : 'translate-x-0.5 bg-zinc-300'
          }`} />
        </div>
      </div>
    </button>
  );
};

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  badge?: string;
  desc?: string;
  icon?: LucideIcon | React.ComponentType<{ className?: string }>;
}

export interface SettingSegmentedProps<T extends string | number> {
  label?: string;
  description?: string;
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  columns?: 2 | 3 | 4 | 5 | 6;
  dataTvPrimaryFocus?: boolean;
}

export function SettingSegmented<T extends string | number>({
  label,
  description,
  options,
  value,
  onChange,
  columns,
  dataTvPrimaryFocus,
}: SettingSegmentedProps<T>) {
  const colClass = columns === 2
    ? 'grid-cols-1 sm:grid-cols-2'
    : columns === 3
    ? 'grid-cols-1 sm:grid-cols-3'
    : columns === 4
    ? 'grid-cols-2 sm:grid-cols-4'
    : columns === 5
    ? 'grid-cols-2 sm:grid-cols-5'
    : columns === 6
    ? 'grid-cols-3 sm:grid-cols-6'
    : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4';

  return (
    <div className="space-y-2.5">
      {(label || description) && (
        <div className="flex items-center justify-between gap-3 pb-1 min-w-0">
          {label && <span className="text-sm sm:text-base font-bold text-white uppercase tracking-wider truncate">{label}</span>}
          {description && <span className="text-xs sm:text-sm text-zinc-300 font-medium truncate">{description}</span>}
        </div>
      )}
      <div className={`grid ${colClass} gap-3`}>
        {options.map((opt, idx) => {
          const isSelected = opt.value === value;
          const Icon = opt.icon;
          return (
            <button
              key={String(opt.value)}
              type="button"
              data-tv-primary-focus={dataTvPrimaryFocus && idx === 0 ? 'true' : undefined}
              onClick={() => onChange(opt.value)}
              className={`tv-focusable min-h-[3.75rem] p-4 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-between ${
                isSelected
                  ? 'bg-[var(--tv-accent)] text-black border-[var(--tv-accent)] shadow-md font-bold'
                  : 'bg-[#1b2030] border-white/10 text-white hover:bg-white/10'
              }`}
            >
              {columns && columns >= 3 ? (
                <>
                  <div className="flex items-center justify-between w-full min-w-0 gap-1.5 mb-1">
                    {Icon ? (
                      <Icon className={`w-4 h-4 shrink-0 ${isSelected ? 'text-black' : 'text-[var(--tv-accent)]'}`} />
                    ) : (
                      <span />
                    )}
                    {opt.badge && (
                      <span className={`text-[0.68rem] font-black uppercase px-2 py-0.5 rounded truncate ${
                        isSelected ? 'bg-black/20 text-black' : 'bg-white/10 text-zinc-300'
                      }`}>
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  <div className={`text-sm sm:text-base font-black truncate w-full ${isSelected ? 'text-black' : 'text-white'}`}>
                    {opt.label}
                  </div>
                  {opt.desc && (
                    <p className={`text-xs mt-0.5 truncate w-full ${isSelected ? 'text-black/80' : 'text-zinc-400'}`}>
                      {opt.desc}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between w-full min-w-0 gap-2">
                    <div className="flex items-center space-x-2 min-w-0 flex-1 truncate">
                      {Icon && <Icon className={`w-5 h-5 shrink-0 ${isSelected ? 'text-black' : 'text-[var(--tv-accent)]'}`} />}
                      <span className={`text-base font-black truncate ${isSelected ? 'text-black' : 'text-white'}`}>
                        {opt.label}
                      </span>
                    </div>
                    {opt.badge && (
                      <span className={`text-xs font-black uppercase px-2 py-0.5 rounded shrink-0 ${
                        isSelected ? 'bg-black/20 text-black' : 'bg-white/10 text-zinc-300'
                      }`}>
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  {opt.desc && (
                    <p className={`text-xs sm:text-sm mt-1 truncate ${isSelected ? 'text-black/85' : 'text-zinc-300'}`}>
                      {opt.desc}
                    </p>
                  )}
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface SettingStatTileProps {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: LucideIcon | React.ComponentType<{ className?: string }>;
  variant?: 'accent' | 'emerald' | 'cyan' | 'purple' | 'amber' | 'default';
  className?: string;
}

export const SettingStatTile: React.FC<SettingStatTileProps> = ({
  label,
  value,
  sublabel,
  icon: Icon,
  variant = 'default',
  className = '',
}) => {
  const valueColorClasses: Record<string, string> = {
    accent: 'text-[var(--tv-accent)]',
    emerald: 'text-emerald-400',
    cyan: 'text-cyan-300',
    purple: 'text-purple-300',
    amber: 'text-amber-300',
    default: 'text-white',
  };

  return (
    <div className={`p-4 rounded-xl bg-[#1b2030] border border-white/10 flex flex-col justify-between min-h-[6rem] min-w-0 ${className}`}>
      <div className="flex items-center justify-between text-zinc-300 mb-1.5 gap-2">
        <span className="text-xs sm:text-sm font-bold uppercase tracking-wider truncate min-w-0">{label}</span>
        {Icon && <Icon className={`w-5 h-5 shrink-0 ${valueColorClasses[variant] || 'text-zinc-400'}`} />}
      </div>
      <div className={`text-2xl sm:text-3xl font-black font-mono tracking-tight truncate ${valueColorClasses[variant] || 'text-white'}`}>
        {value}
      </div>
      {sublabel && <span className="text-xs sm:text-sm text-zinc-300 font-medium truncate mt-0.5">{sublabel}</span>}
    </div>
  );
};

export interface SettingActionButtonProps {
  label: string;
  onClick: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  icon?: LucideIcon | React.ComponentType<{ className?: string }>;
  loading?: boolean;
  disabled?: boolean;
  dataTvPrimaryFocus?: boolean;
  className?: string;
  title?: string;
}

export const SettingActionButton: React.FC<SettingActionButtonProps> = ({
  label,
  onClick,
  variant = 'primary',
  icon: Icon,
  loading = false,
  disabled = false,
  dataTvPrimaryFocus,
  className = '',
  title,
}) => {
  const variantClasses: Record<string, string> = {
    primary: 'bg-[var(--tv-accent)] text-black font-black hover:brightness-110 shadow-lg shadow-[var(--tv-accent-glow)] border border-white',
    secondary: 'bg-[#1b2030] text-white font-bold hover:bg-white/15 border border-white/15',
    danger: 'bg-red-500/20 text-red-300 font-bold hover:bg-red-500/30 border border-red-500/30',
    ghost: 'bg-transparent text-zinc-300 hover:text-white hover:bg-white/10 border border-transparent',
  };

  return (
    <button
      type="button"
      title={title}
      disabled={disabled || loading}
      data-tv-primary-focus={dataTvPrimaryFocus ? 'true' : undefined}
      onClick={onClick}
      className={`tv-focusable min-h-[3.35rem] px-5 py-3 rounded-xl text-sm sm:text-base flex items-center justify-center space-x-2 transition-colors cursor-pointer ${
        variantClasses[variant] || variantClasses.primary
      } ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${className}`}
    >
      {loading ? (
        <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin shrink-0" />
      ) : (
        Icon && <Icon className="w-5 h-5 shrink-0" />
      )}
      {label ? <span className="truncate min-w-0">{label}</span> : null}
    </button>
  );
};

export interface SettingInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helper?: string;
  dataTvPrimaryFocus?: boolean;
}

export const SettingInput: React.FC<SettingInputProps> = ({
  label,
  helper,
  dataTvPrimaryFocus,
  className = '',
  ...rest
}) => {
  return (
    <div className="space-y-1.5 w-full min-w-0">
      {label && <label className="block text-sm sm:text-base font-bold text-white tracking-wide truncate">{label}</label>}
      <input
        data-tv-primary-focus={dataTvPrimaryFocus ? 'true' : undefined}
        className={`tv-focusable w-full min-h-[3.5rem] bg-[#0b0d14] border border-white/15 rounded-xl px-4 py-3 text-base sm:text-lg font-semibold text-white placeholder-zinc-500 focus:outline-none focus:border-[var(--tv-accent)] ${className}`}
        {...rest}
      />
      {helper && <p className="text-xs sm:text-sm text-zinc-300 font-medium truncate">{helper}</p>}
    </div>
  );
};

export interface SettingRowInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  step?: number;
  label: string;
  icon?: LucideIcon | React.ComponentType<{ className?: string }>;
  helper?: string;
  rightSlot?: React.ReactNode;
  dataTvPrimaryFocus?: boolean;
}

/**
 * Single-column 10-foot row input (`[Step + Icon + Label | Input + RightSlot]`)
 * designed so D-pad UP/DOWN traverses smoothly one field at a time.
 */
export const SettingRowInput: React.FC<SettingRowInputProps> = ({
  step,
  label,
  icon: Icon,
  helper,
  rightSlot,
  dataTvPrimaryFocus,
  className = '',
  ...rest
}) => {
  const cleanLabel = step !== undefined ? label.replace(/^\d+\.\s*/, '') : label;
  return (
    <div className="space-y-1 w-full min-w-0">
      <div className="rounded-2xl bg-[#0b0e17] border border-white/15 focus-within:border-[var(--tv-accent)] flex flex-col sm:flex-row sm:items-center overflow-hidden transition-colors">
        <div className="sm:w-56 md:w-64 px-4 py-2.5 sm:py-3.5 flex items-center space-x-2.5 border-b sm:border-b-0 sm:border-r border-white/10 bg-white/[0.025] shrink-0">
          {step !== undefined && (
            <span className="w-6 h-6 rounded-full bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] text-[var(--tv-accent)] text-xs font-mono font-black flex items-center justify-center shrink-0">
              {step}
            </span>
          )}
          {Icon && <Icon className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />}
          <span className="text-sm font-bold text-zinc-200 truncate">{cleanLabel}</span>
        </div>
        <div className="flex-1 min-w-0 flex items-center pr-2">
          <input
            data-tv-primary-focus={dataTvPrimaryFocus ? 'true' : undefined}
            className={`tv-focusable w-full min-h-[3.25rem] bg-transparent px-4 py-2.5 text-base font-semibold text-white placeholder-zinc-500 focus:outline-none ${className}`}
            {...rest}
          />
          {rightSlot && <div className="shrink-0 pl-1.5">{rightSlot}</div>}
        </div>
      </div>
      {helper && <p className="text-xs text-zinc-400 font-medium pl-2 truncate">{helper}</p>}
    </div>
  );
};
