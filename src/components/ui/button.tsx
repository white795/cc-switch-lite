import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-control text-xs font-medium transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        // Dark mode: low-saturation obsidian glass + accent border (matches prototype);
        // Light mode: solid high-contrast accent
        default:
          "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 dark:border dark:border-primary/45 dark:bg-primary/15 dark:text-foreground dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] dark:hover:border-primary/65 dark:hover:bg-primary/25",
        // Destructive action (restrained obsidian coral in dark mode)
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90 dark:border dark:border-destructive/45 dark:bg-destructive/15 dark:text-red-300 dark:hover:bg-destructive/25",
        // Hairline bordered secondary surface
        outline:
          "border border-border bg-inset/80 text-foreground surface-specular hover:bg-elevated hover:border-foreground/15",
        // Quiet elevated surface
        secondary:
          "border border-border/70 bg-secondary text-secondary-foreground hover:bg-elevated hover:text-foreground",
        // Transparent ghost control
        ghost:
          "text-muted-foreground hover:bg-elevated/65 hover:text-foreground",
        // MCP semantic action (kept for backward compatibility)
        mcp: "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 dark:border dark:border-primary/45 dark:bg-primary/15 dark:text-foreground dark:hover:border-primary/65 dark:hover:bg-primary/25",
        // Text link
        link: "text-primary underline-offset-4 hover:underline active:scale-100",
      },
      size: {
        default: "h-8 px-3.5 py-1.5",
        sm: "h-7 rounded-control px-2.5 text-xs",
        lg: "h-9 rounded-control px-5 text-[13px]",
        icon: "h-7 w-7 p-1.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
