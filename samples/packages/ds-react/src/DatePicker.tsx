import ReactDatePicker from 'react-datepicker';

export interface DatePickerProps {
  label: string;
  selected?: Date | null;
  onChange?: (date: Date | null) => void;
}

// A design system component built on a third-party one: its root element is react-datepicker's picker.
export function DatePicker({ label, selected = null, onChange }: DatePickerProps) {
  return <ReactDatePicker ariaLabelledBy={label} selected={selected} onChange={(date) => onChange?.(date)} />;
}
