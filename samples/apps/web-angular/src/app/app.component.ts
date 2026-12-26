import { NgComponentOutlet, NgFor, NgIf } from '@angular/common'; import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Chip, FtngBadgeComponent, FtngButtonComponent, FtngCardComponent, FtngFieldModule, FtngLinkComponent, FtngTooltipDirective, FtngTrackDirective } from '@failte/ds-angular';
// Not Material, so its tag is matched only by Angular's naming convention and marked guessed.
import { NgxSpinnerComponent } from 'ngx-spinner';
// An icon from the design system's /icons subpath, passed to components as an input.
import { FtngCloseIconComponent } from '@failte/ds-angular/icons';
import { NoticeComponent } from './notice/notice.component';
import { SummaryComponent } from './summary/summary.component';

// Standalone component with an external template (templateUrl).
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [NgComponentOutlet, NgFor, NgIf, Chip, FtngBadgeComponent, FtngButtonComponent, FtngCardComponent, FtngFieldModule, FtngLinkComponent, FtngTooltipDirective, FtngTrackDirective, MatButtonModule, MatIconModule, NgxSpinnerComponent, NoticeComponent, SummaryComponent],
  templateUrl: './app.component.html',
  // Lets the template use the web component design system's tags, such as <failte-badge>.
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
export class AppComponent {
  ready = true;
  notices = ['statement'];
  formats = ['csv'];
  mode = 'summary';
  saveHint = 'Saves a copy you can finish later';
  // Classes the template binds to inputs: the design system's icon is a use of ftng-close-icon where
  // it's bound; the spinner, from another package, isn't counted.
  protected readonly closeIcon = FtngCloseIconComponent;
  protected readonly spinner = NgxSpinnerComponent;
}
