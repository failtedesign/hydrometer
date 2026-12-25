import { NgIf } from '@angular/common'; import { Component } from '@angular/core';
import { FtngAlertComponent, FtngButtonComponent } from '@failte/ds-angular';

// Standalone component with an inline template.
@Component({
  selector: 'app-summary',
  standalone: true,
  imports: [NgIf, FtngAlertComponent, FtngButtonComponent],
  template: `
    <section>
      <ng-container><ftng-alert kind="warning">Email is not verified.</ftng-alert></ng-container> <!-- expect: ds ftng-alert props={"kind":"warning"} syntax=template -->
      <ng-template [ngIf]="true"><ftng-button variant="secondary">Verify</ftng-button></ng-template> <!-- expect: ds ftng-button props={"variant":"secondary"} syntax=template -->
    </section>
  `,
})
export class SummaryComponent {}
