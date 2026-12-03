import { TextInput, type TextInputType } from "@astryxdesign/core/TextInput";
import { cn } from "@/lib/care/utils";

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

const textInputTypes: readonly TextInputType[] = ["text", "password", "email", "search", "tel", "url"];

export function Input({ label, error, className, id, ...props }: InputProps) {
  const inputId = id ?? label?.replace(/\s/g, "-").toLowerCase();
  const {
    type = "text", value, onChange, required, disabled, readOnly,
    name, autoFocus, spellCheck, size, autoCapitalize, ...inputProps
  } = props;
  const textInputType = textInputTypes.find((supportedType) => supportedType === type);

  // 날짜와 숫자는 브라우저의 기본 입력 동작을, 비활성 필드는 기본 포커스 동작을 유지한다.
  if (label && typeof value === "string" && textInputType && !disabled && size === undefined && autoCapitalize === undefined) {
    return (
      <TextInput
        {...inputProps}
        id={id}
        label={label}
        type={textInputType}
        value={value}
        onChange={onChange ? (_, event) => onChange(event) : undefined}
        htmlName={name}
        isRequired={required}
        isReadOnly={readOnly}
        hasAutoFocus={autoFocus}
        hasSpellCheck={spellCheck === undefined ? undefined : spellCheck === true || spellCheck === "true"}
        status={error ? { type: "error", message: error } : undefined}
        containerClassName={className}
        controlClassName="min-h-11 sm:min-h-0"
      />
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={inputId} className="text-sm font-medium text-slate-700">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={cn(
          "min-h-11 rounded-lg border border-slate-300 px-3 py-2 text-base outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 sm:text-sm",
          error && "border-red-500",
          className,
        )}
        {...props}
      />
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
