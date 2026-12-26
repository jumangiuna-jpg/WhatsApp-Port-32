#import "ViewController.h"

@implementation ViewController

- (void)viewDidLoad {
    [super viewDidLoad];

    WKWebViewConfiguration *configuration =
    [[WKWebViewConfiguration alloc] init];

    self.webView = [[WKWebView alloc]
        initWithFrame:self.view.bounds
        configuration:configuration];

    self.webView.autoresizingMask =
        UIViewAutoresizingFlexibleWidth |
        UIViewAutoresizingFlexibleHeight;

    [self.view addSubview:self.webView];

    NSString *path = [[NSBundle mainBundle]
        pathForResource:@"index"
        ofType:@"html"];

    if (path) {
        NSURL *url = [NSURL fileURLWithPath:path];
        [self.webView loadFileURL:url
            allowingReadAccessToURL:url.URLByDeletingLastPathComponent];
    }
}

@end
