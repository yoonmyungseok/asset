import { Button as AstryxButton } from "@astryxdesign/core/Button";
import { cn } from "@/lib/care/utils";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "sm" | "md";
}

export function Button({
  children,
  className,
  variant = "primary",
  size = "md",
  disabled,
  type,
  "aria-label": ariaLabel,
  ...props
}: ButtonProps) {
  // 기존 폼의 제출과 비활성 동작을 유지하면서 Astryx에 버튼 상태를 전달한다.
  const nativeState = { disabled };
  const label = ariaLabel ?? (typeof children === "string" ? children : "");

  return (
    <AstryxButton
      {...props}
      {...nativeState}
      type={type ?? "submit"}
      label={label}
      aria-label={ariaLabel}
      variant={variant === "danger" ? "destructive" : variant}
      size={size}
      isDisabled={disabled}
      className={cn(size === "md" && "min-h-11 sm:min-h-0", className)}
    >
      {children}
    </AstryxButton>
  );
}
