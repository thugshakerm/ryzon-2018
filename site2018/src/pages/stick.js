'use strict';

angular.module('robloxApp').directive('stickToTop', ['$window', ($window) => ({
  restrict: 'A',
  scope: { isElementAtTop: '=' },
  link(scope, element) {
    const { top } = element[0].getBoundingClientRect();
    angular.element($window).bind('scroll', () => {
      const scrolled = $window.pageYOffset;
      const stuck = scope.isElementAtTop ? scrolled > top : scrolled >= top;
      if (stuck !== Boolean(scope.isElementAtTop)) scope.$apply(() => { scope.isElementAtTop = stuck; });
    });
  },
})]);
