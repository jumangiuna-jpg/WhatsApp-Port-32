#import "AppDelegate.h"
#import "ViewController.h"

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application
didFinishLaunchingWithOptions:(NSDictionary *)launchOptions {

    self.window = [[UIWindow alloc] initWithFrame:[[UIScreen mainScreen] bounds]];

    ViewController *controller = [[ViewController alloc] init];

    self.window.rootViewController = controller;
    [self.window makeKeyAndVisible];

    return YES;
}

@end
